import {
  Controller,
  Get,
  Post,
  Body,
  Headers,
  Param,
  ConflictException,
  NotFoundException,
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { actor, requireRole, parse, pool, tx } from "./common";
import { register, login } from "./auth";
import { z } from "zod";
import { validAmount, move } from "./money";
import Redis from "ioredis";
const limiter = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: 1,
});
async function limit(tenant: string) {
  let n: number;
  try {
    n = Number(
      await limiter.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n",
        1,
        "bank:mutations:" + tenant,
      ),
    );
  } catch {
    throw new ServiceUnavailableException("Rate limiter unavailable");
  }
  if (n > 60) throw new HttpException("Rate limit exceeded", 429);
}
const id = z.string().uuid();
const request = z.object({
  key: z.string().min(8).max(128),
  to: id,
  amount: z.number().refine(validAmount, "Use positive integer cents"),
});
@Controller()
export class Api {
  @Get("health") health() {
    return { ok: true };
  }
  @Post("register") register(@Body() b: unknown) {
    return register(b);
  }
  @Post("login") login(@Body() b: unknown) {
    return login(b);
  }
  @Get("accounts") async accounts(@Headers("authorization") h: string) {
    const a = actor(h);
    return (
      await pool.query(
        "SELECT id,name,balance FROM accounts WHERE tenant_id=$1 AND NOT system ORDER BY name",
        [a.tenant],
      )
    ).rows;
  }
  @Post("accounts") async create(
    @Headers("authorization") h: string,
    @Body() b: unknown,
  ) {
    const a = actor(h);
    requireRole(a, "ADMIN");
    const { name } = parse(
      z.object({ name: z.string().trim().min(2).max(100) }),
      b,
    );
    return (
      await pool.query(
        "INSERT INTO accounts(tenant_id,name) VALUES($1,$2) RETURNING id,name,balance",
        [a.tenant, name],
      )
    ).rows[0];
  }
  @Post("funding") async funding(
    @Headers("authorization") h: string,
    @Body() b: unknown,
  ) {
    const a = actor(h);
    requireRole(a, "ADMIN");
    await limit(a.tenant);
    const p = parse(request, b);
    const sys = (
      await pool.query(
        "INSERT INTO accounts(tenant_id,name,system) VALUES($1,'DEMO CLEARING',true) ON CONFLICT (tenant_id) WHERE system DO UPDATE SET name=EXCLUDED.name RETURNING id",
        [a.tenant],
      )
    ).rows[0];
    return this.execute(a.tenant, sys.id, p, true);
  }
  @Post("transfers") async transfer(
    @Headers("authorization") h: string,
    @Body() b: unknown,
  ) {
    const a = actor(h);
    requireRole(a, "ADMIN");
    await limit(a.tenant);
    const p = parse(request.extend({ from: id }), b);
    return this.execute(a.tenant, p.from, p, false);
  }
  private async execute(
    tenant: string,
    from: string,
    p: { key: string; to: string; amount: number },
    funding: boolean,
  ) {
    if (from === p.to)
      throw new BadRequestException("Different accounts required");
    return tx(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        tenant + ":" + p.key,
      ]);
      const old = (
        await c.query(
          "SELECT * FROM transfers WHERE tenant_id=$1 AND request_key=$2",
          [tenant, p.key],
        )
      ).rows[0];
      if (old) {
        if (
          old.from_id !== from ||
          old.to_id !== p.to ||
          BigInt(old.amount) !== BigInt(p.amount)
        )
          throw new ConflictException(
            "Key already used with different payload",
          );
        return { ...old, replayed: true };
      }
      const rows = (
        await c.query(
          "SELECT * FROM accounts WHERE tenant_id=$1 AND id IN ($2,$3) ORDER BY id FOR UPDATE",
          [tenant, from, p.to],
        )
      ).rows;
      const f = rows.find((r) => r.id === from),
        t = rows.find((r) => r.id === p.to);
      if (!f || !t || t.system || f.system !== funding)
        throw new NotFoundException("Account not found");
      let m;
      try {
        m = move(
          BigInt(f.balance),
          BigInt(t.balance),
          BigInt(p.amount),
          funding,
        );
      } catch {
        throw new ConflictException("Insufficient funds");
      }
      await c.query("UPDATE accounts SET balance=$1 WHERE id=$2", [
        m.from.toString(),
        from,
      ]);
      await c.query("UPDATE accounts SET balance=$1 WHERE id=$2", [
        m.to.toString(),
        p.to,
      ]);
      const transfer = (
        await c.query(
          "INSERT INTO transfers(tenant_id,request_key,from_id,to_id,amount) VALUES($1,$2,$3,$4,$5) RETURNING *",
          [tenant, p.key, from, p.to, p.amount],
        )
      ).rows[0];
      await c.query(
        "INSERT INTO postings(transfer_id,account_id,delta) VALUES($1,$2,$3),($1,$4,$5)",
        [transfer.id, from, -p.amount, p.to, p.amount],
      );
      await c.query("INSERT INTO outbox(tenant_id,payload) VALUES($1,$2)", [
        tenant,
        JSON.stringify({
          type: "TRANSFER_POSTED",
          transferId: transfer.id,
          amount: p.amount,
        }),
      ]);
      return transfer;
    });
  }
  @Get("transfers") async transfers(@Headers("authorization") h: string) {
    return (
      await pool.query(
        "SELECT * FROM transfers WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100",
        [actor(h).tenant],
      )
    ).rows;
  }
  @Get("accounts/:id/ledger") async ledger(
    @Headers("authorization") h: string,
    @Param("id") raw: string,
  ) {
    return (
      await pool.query(
        "SELECT p.* FROM postings p JOIN accounts a ON a.id=p.account_id WHERE a.tenant_id=$1 AND a.id=$2 AND NOT a.system ORDER BY p.id DESC",
        [actor(h).tenant, parse(id, raw)],
      )
    ).rows;
  }
  @Get("reconciliation") async reconcile(@Headers("authorization") h: string) {
    const a = actor(h);
    return (
      await pool.query(
        "SELECT a.id,a.name,a.balance,COALESCE(sum(p.delta),0)::text AS ledger_balance,a.balance=COALESCE(sum(p.delta),0) AS balanced FROM accounts a LEFT JOIN postings p ON p.account_id=a.id WHERE a.tenant_id=$1 GROUP BY a.id ORDER BY a.name",
        [a.tenant],
      )
    ).rows;
  }
  @Get("events") async events(@Headers("authorization") h: string) {
    return (
      await pool.query(
        "SELECT * FROM received_events WHERE tenant_id=$1 ORDER BY received_at DESC LIMIT 100",
        [actor(h).tenant],
      )
    ).rows;
  }
}

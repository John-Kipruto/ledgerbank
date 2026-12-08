export const MAX_AMOUNT = 100_000_000_00;
export function validAmount(n: number) {
  return Number.isSafeInteger(n) && n > 0 && n <= MAX_AMOUNT;
}
export function move(from: bigint, to: bigint, amount: bigint, system = false) {
  if (amount <= 0n || (!system && from < amount))
    throw Error("Insufficient funds or invalid amount");
  return { from: from - amount, to: to + amount };
}

import React, { useState } from "react";
import {
  SafeAreaView,
  ScrollView,
  Text,
  TextInput,
  Pressable,
  View,
  StyleSheet,
} from "react-native";
import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import AsyncStorage from "@react-native-async-storage/async-storage";
const name = "LedgerBank",
  base = process.env.EXPO_PUBLIC_API_URL || "http://10.0.2.2:3201/api",
  views = ["accounts", "transfers", "reconciliation"],
  actions = [
    {
      label: "Create account",
      path: "accounts",
      method: "POST",
      fields: ["name"],
    },
    {
      label: "Fund demo account",
      path: "funding",
      method: "POST",
      fields: ["to", "amount", "key"],
    },
    {
      label: "Transfer",
      path: "transfers",
      method: "POST",
      fields: ["from", "to", "amount", "key"],
    },
  ];
export default function App() {
  const [email, E] = useState(""),
    [password, P] = useState(""),
    [token, T] = useState(""),
    [output, O] = useState(""),
    [selected, S] = useState(0),
    [fields, F] = useState<Record<string, string>>({}),
    [busy, B] = useState(false);
  const action = actions[selected];
  async function call(path: string, body?: unknown, method?: string) {
    const res = await fetch(base + "/" + path, {
      method: method || (body === undefined ? "GET" : "POST"),
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok)
      throw Error(
        typeof data.message === "string" ? data.message : JSON.stringify(data),
      );
    return data;
  }
  async function run(fn: () => Promise<unknown>) {
    B(true);
    try {
      O(JSON.stringify(await fn(), null, 2));
    } catch (e) {
      O(String(e));
    } finally {
      B(false);
    }
  }
  function button(label: string, fn: () => void) {
    return (
      <Pressable
        key={label}
        disabled={busy}
        style={[styles.button, busy && { opacity: 0.5 }]}
        onPress={fn}
      >
        <Text style={styles.buttonText}>{label}</Text>
      </Pressable>
    );
  }
  async function submit() {
    const b: Record<string, unknown> = {};
    for (const f of action.fields)
      b[f] = ["lat", "lon", "amount"].includes(f)
        ? Number(fields[f])
        : fields[f] || "";
    let path = action.path;
    if (path.includes(":id")) {
      path = path.replace(":id", encodeURIComponent(String(b.id)));
      delete b.id;
    }
    if ("key" in b && !b.key) b.key = Crypto.randomUUID();
    return call(path, b, action.method);
  }
  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.kicker}>ENGINEERING SANDBOX</Text>
        <Text style={styles.title}>{name}</Text>
        <Text style={styles.subtitle}>Mobile workspace</Text>
        {!token ? (
          <View style={styles.card}>
            <Text style={styles.heading}>Sign in</Text>
            <TextInput
              style={styles.input}
              autoCapitalize="none"
              placeholder="Email"
              value={email}
              onChangeText={E}
            />
            <TextInput
              style={styles.input}
              secureTextEntry
              placeholder="Password"
              value={password}
              onChangeText={P}
            />
            {button(
              "Sign in",
              () =>
                void run(async () => {
                  const r = await call("login", { email, password });
                  await SecureStore.setItemAsync("token", r.token);
                  T(r.token);
                  P("");
                  return "Signed in";
                }),
            )}
            {button(
              "Restore session",
              () =>
                void run(async () => {
                  T((await SecureStore.getItemAsync("token")) || "");
                  return "Session restored";
                }),
            )}
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.heading}>Workspace views</Text>
              {views.map((v) => button(v, () => void run(() => call(v))))}
            </View>
            <View style={styles.card}>
              <Text style={styles.heading}>Operations</Text>
              {actions.map((a, i) =>
                button((selected === i ? "• " : "") + a.label, () => {
                  S(i);
                  F({});
                }),
              )}
              {action.fields.map((f) => (
                <TextInput
                  key={f}
                  style={styles.input}
                  placeholder={f}
                  value={fields[f] || ""}
                  onChangeText={(v) => F((old) => ({ ...old, [f]: v }))}
                />
              ))}
              {button("Execute", () => void run(submit))}
            </View>
            {button(
              "Sign out",
              () =>
                void run(async () => {
                  await SecureStore.deleteItemAsync("token");
                  await AsyncStorage.removeItem("fleet-queue");
                  T("");
                  F({});
                  return "Signed out";
                }),
            )}
          </>
        )}
        <View style={styles.card}>
          <Text style={styles.heading}>Result</Text>
          <Text selectable>{output}</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#eaf1f3" },
  container: { padding: 22, gap: 14 },
  kicker: {
    color: "#126552",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 2,
  },
  title: { fontSize: 34, fontWeight: "800", color: "#142b34" },
  subtitle: { fontSize: 16, color: "#536c76" },
  card: { padding: 16, backgroundColor: "white", borderRadius: 14, gap: 10 },
  heading: { fontSize: 18, fontWeight: "700", color: "#142b34" },
  input: {
    borderWidth: 1,
    borderColor: "#cbd9df",
    borderRadius: 8,
    padding: 12,
  },
  button: { backgroundColor: "#126552", borderRadius: 8, padding: 12 },
  buttonText: { color: "white", fontWeight: "700" },
});

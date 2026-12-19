import { createClient } from "npm:@supabase/supabase-js@2";
import bcrypt from "npm:bcryptjs@2.4.3";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: cors });
}
function keyFromEnv(name: string, legacyName: string) {
  const raw = Deno.env.get(name);
  if (raw) {
    try { const parsed = JSON.parse(raw); if (parsed.default) return parsed.default; } catch { /* legacy string */ }
    if (!raw.trim().startsWith("{")) return raw;
  }
  return Deno.env.get(legacyName) ?? "";
}
const url = Deno.env.get("SUPABASE_URL") ?? "";
const secretKey = keyFromEnv("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
const publishableKey = keyFromEnv("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
if (!url || !secretKey || !publishableKey) console.error("Missing Supabase function environment configuration.");

const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
const authClient = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });

const validNick = (n: unknown): n is string =>
  typeof n === "string" && /^[a-zA-Zа-яА-ЯёЁ0-9_]{3,20}$/.test(n.trim());
const nickKey = (n: string) => n.trim().toLocaleLowerCase("en-US");
const digest = async (value: string) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");
};
const randomToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};
async function issueSession(accountId: string) {
  const token = randomToken();
  const tokenHash = await digest(token);
  const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await admin.from("zb_sessions").insert({
    token_hash: tokenHash, account_id: accountId, expires_at: expires,
  });
  if (error) throw error;
  return { token, expires_at: expires };
}
async function accountForToken(token: string) {
  if (typeof token !== "string" || token.length < 30 || token.length > 200) return null;
  const tokenHash = await digest(token);
  const { data, error } = await admin.from("zb_sessions")
    .select("account_id,expires_at").eq("token_hash", tokenHash)
    .gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw error;
  return data?.account_id ? data.account_id as string : null;
}
async function legacyPasswordValid(account: any, password: string) {
  if (!account.auth_user_id) return false;
  const { data, error } = await admin.auth.admin.getUserById(account.auth_user_id);
  if (error || !data?.user?.email) return false;
  const { error: signInError } = await authClient.auth.signInWithPassword({
    email: data.user.email, password,
  });
  return !signInError;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  if (!url || !secretKey || !publishableKey) return json(500, { error: "Server is not configured" });
  if (req.headers.get("apikey") !== publishableKey) return json(401, { error: "Unauthorized" });

  try {
    const body = await req.json();
    const action = body?.action;
    const nickname = typeof body?.nickname === "string" ? body.nickname.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const key = nickKey(nickname);

    if (["register", "login"].includes(action)) {
      if (!validNick(nickname)) return json(400, { error: "Ник: 3–20 символов, буквы, цифры и _." });
      if (password.length < 10 || password.length > 64) {
        return json(400, { error: "Пароль должен содержать от 10 до 64 символов." });
      }

      if (action === "register") {
        const passwordHash = await bcrypt.hash(password, 12);
        const { data: account, error } = await admin.from("zb_accounts")
          .insert({ nickname, nickname_key: key, password_hash: passwordHash })
          .select("id,nickname").single();
        if (error?.code === "23505") return json(409, { error: "Этот ник уже занят." });
        if (error) throw error;
        const session = await issueSession(account.id);
        return json(200, { ...session, nickname: account.nickname });
      }

      const { data: attempt } = await admin.from("zb_auth_attempts")
        .select("blocked_until").eq("nickname_key", key).maybeSingle();
      if (attempt?.blocked_until && new Date(attempt.blocked_until).getTime() > Date.now()) {
        return json(429, { error: "Слишком много попыток. Попробуй позже." });
      }
      const { data: account, error } = await admin.from("zb_accounts")
        .select("id,nickname,password_hash,auth_user_id").eq("nickname_key", key).maybeSingle();
      if (error) throw error;
      let valid = false;
      if (account?.password_hash) valid = await bcrypt.compare(password, account.password_hash);
      else if (account?.auth_user_id) valid = await legacyPasswordValid(account, password);

      if (!account || !valid) {
        await admin.rpc("zb_auth_failure", { p_nickname_key: key });
        return json(401, { error: "Неверный ник или пароль." });
      }
      await admin.rpc("zb_auth_clear", { p_nickname_key: key });
      const session = await issueSession(account.id);
      return json(200, { ...session, nickname: account.nickname });
    }

    if (action === "leaderboard_get") {
      const { data, error } = await admin.from("zb_leaderboard")
        .select("nickname,wave,score,updated_at")
        .order("wave", { ascending: false }).order("score", { ascending: false })
        .order("updated_at", { ascending: true }).limit(50);
      if (error) throw error;
      return json(200, { rows: data ?? [] });
    }

    const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const accountId = await accountForToken(token);
    if (!accountId) return json(401, { error: "Сессия истекла. Войди снова." });

    if (action === "logout") {
      await admin.from("zb_sessions").delete().eq("token_hash", await digest(token));
      return json(200, { ok: true });
    }
    if (action === "save") {
      const gameData = body?.game_data;
      if (!gameData || typeof gameData !== "object" || JSON.stringify(gameData).length > 1000000) {
        return json(400, { error: "Некорректное сохранение." });
      }
      const { error } = await admin.from("zb_player_saves").upsert({
        account_id: accountId, game_data: gameData, updated_at: new Date().toISOString(),
      }, { onConflict: "account_id" });
      if (error) throw error;
      return json(200, { ok: true });
    }
    if (action === "restore") {
      const { data: account, error: accountError } = await admin.from("zb_accounts")
        .select("nickname").eq("id", accountId).single();
      if (accountError) throw accountError;
      const { data: save, error } = await admin.from("zb_player_saves")
        .select("game_data").eq("account_id", accountId).maybeSingle();
      if (error) throw error;
      if (!save?.game_data) return json(404, { error: "Облачное сохранение пока пустое." });
      return json(200, { nickname: account.nickname, game_data: save.game_data });
    }
    if (action === "leaderboard_submit") {
      const wave = Math.floor(Number(body?.wave));
      if (!Number.isFinite(wave) || wave < 1 || wave > 100) return json(400, { error: "Некорректная волна." });
      const { data: account, error: accountError } = await admin.from("zb_accounts")
        .select("nickname").eq("id", accountId).single();
      if (accountError) throw accountError;
      const { data: old } = await admin.from("zb_leaderboard")
        .select("wave,score").eq("account_id", accountId).maybeSingle();
      if (!old || wave > old.wave) {
        const { error } = await admin.from("zb_leaderboard").upsert({
          account_id: accountId, nickname: account.nickname, wave, score: wave,
          updated_at: new Date().toISOString(),
        }, { onConflict: "account_id" });
        if (error) throw error;
      }
      return json(200, { ok: true });
    }
    return json(400, { error: "Unknown action" });
  } catch (error) {
    console.error("zombie-auth error", error);
    return json(500, { error: "Внутренняя ошибка сервера." });
  }
});

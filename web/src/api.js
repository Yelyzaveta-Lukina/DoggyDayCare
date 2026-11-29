// Browser side of the chat API. Every Claude call goes through the Netlify Function at
// /api/chat; the browser never sees the API key.

const ENDPOINT = "/api/chat";

function headers(password) {
  const h = { "content-type": "application/json" };
  if (password) h["x-app-password"] = password;
  return h;
}

async function errorFrom(res) {
  try {
    const data = await res.json();
    if (data?.error) return data.error;
  } catch {
    /* not JSON */
  }
  if (res.status === 404) return "The chat function was not found. Run with `netlify dev` locally, or deploy to Netlify.";
  return `Request failed (${res.status}).`;
}

export async function getStatus() {
  try {
    const res = await fetch(ENDPOINT, { method: "GET" });
    if (!res.ok) return { ok: false, error: await errorFrom(res) };
    return await res.json();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// POST a streamed call. Calls onText(delta) as text arrives.
// Resolves to { text, stop, error } — stop is "end_turn", "max_tokens", "refusal",
// "time_limit", "cut_off" (stream ended without a done event) or "aborted".
export async function streamCall(body, { onText, signal, password } = {}) {
  let text = "";
  let res;
  try {
    res = await fetch(ENDPOINT, { method: "POST", headers: headers(password), body: JSON.stringify(body), signal });
  } catch (err) {
    if (err.name === "AbortError") return { text, stop: "aborted" };
    return { text, error: `Network error: ${err.message}` };
  }
  if (!res.ok || !res.body) return { text, error: await errorFrom(res), status: res.status };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let stop = null;
  let error = null;
  const handle = (line) => {
    if (!line.trim()) return;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      return;
    }
    if (ev.t === "text") {
      text += ev.v;
      onText?.(ev.v, text);
    } else if (ev.t === "done") stop = ev.stop || "end_turn";
    else if (ev.t === "error") error = ev.v;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        handle(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
      }
    }
    handle(buffer);
  } catch (err) {
    if (err.name === "AbortError") return { text, stop: "aborted" };
    return { text, error: `Connection lost: ${err.message}` };
  }
  if (error) return { text, error, stop: error === "Stopped." ? "aborted" : null };
  return { text, stop: stop ?? "cut_off" };
}

export async function postJson(body, { signal, password } = {}) {
  let res;
  try {
    res = await fetch(ENDPOINT, { method: "POST", headers: headers(password), body: JSON.stringify(body), signal });
  } catch (err) {
    if (err.name === "AbortError") return { aborted: true };
    return { error: `Network error: ${err.message}` };
  }
  if (!res.ok) return { error: await errorFrom(res), status: res.status };
  return res.json();
}

export const STOP_NOTES = {
  max_tokens: "The answer hit its length limit. Ask “continue” for the rest.",
  time_limit: "The answer was cut off by the 60-second limit on Netlify Functions. Ask “continue”, or ask a narrower question.",
  cut_off: "The connection closed before the answer finished (probably the 60-second limit). Ask “continue”.",
  refusal: "Claude declined to answer this request.",
  aborted: "Stopped.",
};

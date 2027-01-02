// Backend client: bearer token for registered users, per-design guest token for guests.
import { HE } from "./strings.he.js";
const BASE = `${(window.APP_CONFIG && window.APP_CONFIG.apiUrl) || ""}/api/v1`;

export class ApiError extends Error {
  constructor(status, body) {
    super(body.message || HE.api1);
    this.status = status;
    this.body = body;
  }
}

export const auth = {
  get token() { return localStorage.getItem("token"); },
  get user() { try { return JSON.parse(localStorage.getItem("user") || "null"); } catch { return null; } },
  set(token, user) { localStorage.setItem("token", token); localStorage.setItem("user", JSON.stringify(user)); },
  clear() { localStorage.removeItem("token"); localStorage.removeItem("user"); },
};

export const guest = {
  get: (id) => localStorage.getItem(`guest:${id}`),
  set: (id, token) => localStorage.setItem(`guest:${id}`, token),
  drop: (id) => localStorage.removeItem(`guest:${id}`),
};

export async function api(path, { method = "GET", body, configId } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  const gt = configId && guest.get(configId);
  if (gt) headers["X-Guest-Token"] = gt;
  const invite = configId && JSON.parse(sessionStorage.getItem(`invite:${configId}`) || "null");
  if (invite?.role === "partner") headers["X-Invite-Token"] = invite.token;  // designing together (task 29)
  let res;
  try {
    res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, { code: "network", message: HE.api2 });
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && auth.token) auth.clear();
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

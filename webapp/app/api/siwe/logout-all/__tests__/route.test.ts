import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  setCookie: vi.fn(),
  verify: vi.fn(),
  revoke: vi.fn(),
  revokeAll: vi.fn(),
}))

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "cookie" }), set: mocks.setCookie }),
}))
vi.mock("@/app/lib/siwe/jwt", () => ({ verifySiweSessionJwt: mocks.verify }))
vi.mock("@/app/lib/siwe/session-store", () => ({
  sessionIdOf: (jti: string) => `id:${jti}`,
  revokeSiweSession: mocks.revoke,
  revokeSiweWallet: mocks.revokeAll,
}))

import { POST as logout } from "../../logout/route"
import { POST as logoutAll } from "../route"

const request = () => new Request("https://app.avana.cc/api/siwe/logout", {
  method: "POST",
  headers: { host: "app.avana.cc", origin: "https://app.avana.cc" },
})

describe("SIWE logout", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.verify.mockReturnValue({ jti: "session" })
    mocks.revokeAll.mockResolvedValue(true)
  })

  it("revokes the requesting session or its wallet's sessions before clearing the cookie", async () => {
    expect((await logout(request())).status).toBe(204)
    expect(mocks.revoke).toHaveBeenCalledWith("id:session")
    expect((await logoutAll(request())).status).toBe(204)
    expect(mocks.revokeAll).toHaveBeenCalledWith("id:session")
    expect(mocks.setCookie).toHaveBeenCalledTimes(2)
  })

  it("refuses to sign out everywhere with an inactive session", async () => {
    mocks.revokeAll.mockResolvedValue(false)
    expect((await logoutAll(request())).status).toBe(401)
    expect(mocks.setCookie).not.toHaveBeenCalled()
  })

  it("returns an error and keeps the cookie when revocation is unavailable", async () => {
    mocks.revoke.mockRejectedValue(new Error("store unavailable"))
    mocks.revokeAll.mockRejectedValue(new Error("store unavailable"))
    expect((await logout(request())).status).toBe(503)
    expect((await logoutAll(request())).status).toBe(503)
    expect(mocks.setCookie).not.toHaveBeenCalled()
  })
})

import { describe, expect, it } from "vitest"
import { followSendShowing, heldSend, heldSendOn, holdSend, releaseSend } from "@/app/lib/routers/held-send"

describe("a send a page follows", () => {
  it("tells the page when it is held and when it goes on, and is held only while followed", async () => {
    const shown: boolean[] = []
    let land: () => void = () => {}
    const following = followSendShowing(() => new Promise<string>((resolve) => (land = () => resolve("landed"))), (isHeld) => shown.push(isHeld))
    expect(holdSend({ hash: "0x01", chainId: 11155111 })).toBe(true)
    // A later look that finds more keeps it held, said once.
    expect(holdSend({ batchId: "b" })).toBe(true)
    expect(heldSend()).toMatchObject({ hash: "0x01", batchId: "b", chainId: 11155111 })
    expect(heldSendOn("/umbrella")).not.toBeNull()
    releaseSend()
    land()
    expect(await following).toBe("landed")
    expect(shown).toEqual([true, false])
    expect(heldSend()).toBeNull()
    expect(holdSend({ hash: "0x02" })).toBe(false)
  })
})

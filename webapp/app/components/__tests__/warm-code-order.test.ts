import { describe, expect, it } from "vitest"
import { PAGE_CODE, pageCodeKeyOf, partsFrom } from "../warm-code"

describe("the page code a link opens", () => {
  it("names the page that serves an address", () => {
    expect(pageCodeKeyOf("/earn")).toBe("/earn")
    expect(pageCodeKeyOf("/earn/sandbox/usdc")).toBe("/earn/*/*")
    expect(pageCodeKeyOf("/leverage/sepolia/uniswap-v4-loop-stable/gho-usdc?borrow=gho")).toBe("/leverage/*/*/*")
    expect(pageCodeKeyOf("/borrow/sandbox/collateral/balancer-stable/gho-usdc")).toBe("/borrow/*/collateral/*/*")
    expect(pageCodeKeyOf("/borrow/sandbox/borrowable/uniswap-v3-blue-chip/usdc")).toBe("/borrow/*/borrowable/*/*")
    expect(pageCodeKeyOf("/")).toBe("/")
  })

  it("names none for an action's address or a page with no code of its own", () => {
    expect(pageCodeKeyOf("/earn/sandbox/usdc?action=deposit")).toBeNull()
    expect(pageCodeKeyOf("/support-center")).toBeNull()
  })

  it("puts the pages a list's rows open first, and keeps every other part in its order", () => {
    const parts = Object.values(PAGE_CODE)
    const fromBorrow = partsFrom("/borrow", parts)
    expect(fromBorrow.slice(0, 2)).toEqual([PAGE_CODE["/borrow/*/collateral/*/*"], PAGE_CODE["/borrow/*/borrowable/*/*"]])
    expect(fromBorrow).toHaveLength(parts.length)
    expect(fromBorrow.slice(2)).toEqual(parts.filter((part) => !fromBorrow.slice(0, 2).includes(part)))
    expect(partsFrom("/portfolio", parts)).toBe(parts)
  })

  it("leaves a list of parts that holds no page code as it is", () => {
    const late = [() => Promise.resolve(1)]
    expect(partsFrom("/earn", late)).toBe(late)
  })
})

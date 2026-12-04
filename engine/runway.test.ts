import fc from "fast-check";
import { expect, test } from "vitest";
import { fixture } from "./cases/check.ts";
import { planLock, planRunway, usdcMonths } from "./planner.ts";

test("with no spare USDC the runway is the lock itself", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 24 }),
      fc.integer({ min: 1, max: 250 }),
      fc.integer({ min: 0, max: 99 }),
      (months, monthlyBurn, usdc) => {
        const input = { ...fixture.input, months, monthlyBurn, vaultUsdc: usdc / 100, fundingBuffer: 0 };
        const runway = planRunway(input, fixture.market);
        expect(runway.usdcMonths).toBe(0);
        expect(runway.input).toEqual(input);
        expect(runway.decision).toEqual(planLock(input, fixture.market));
      },
    ),
  );
});

test("USDC pays whole months after the buffer and the lock covers the rest", () => {
  const input = { ...fixture.input, months: 12, monthlyBurn: 100, vaultUsdc: 680, fundingBuffer: 50 };
  const runway = planRunway(input, fixture.market);
  expect(runway.usdcMonths).toBe(6);
  expect(runway.input).toMatchObject({ months: 6, vaultUsdc: 80, fundingBuffer: 50 });
  expect(runway.decision).toMatchObject({ status: "ready", requestedUsd: 600 });
  if (runway.decision.status === "ready") expect(runway.decision.paydays).toHaveLength(6);
});

test("a runway the USDC already pays needs no lock", () => {
  const input = { ...fixture.input, months: 12, monthlyBurn: 100, vaultUsdc: 1250, fundingBuffer: 50 };
  expect(planRunway(input, fixture.market)).toEqual({
    usdcMonths: 12,
    input,
    decision: { status: "covered", requestedUsd: 1200, message: "Vault USDC covers the requested payroll." },
  });
});

test("an invalid request is refused before any USDC is set aside", () => {
  const input = { ...fixture.input, months: 25, vaultUsdc: 10_000 };
  expect(planRunway(input, fixture.market)).toMatchObject({
    usdcMonths: 0,
    input,
    decision: { status: "refused", reason: "input" },
  });
});

test.each([
  { monthlyBurn: 100, vaultUsdc: 40, fundingBuffer: 50, months: 0 },
  { monthlyBurn: 100, vaultUsdc: 50, fundingBuffer: 50, months: 0 },
  { monthlyBurn: 0, vaultUsdc: 500, fundingBuffer: 0, months: 0 },
  { monthlyBurn: 100, vaultUsdc: 349.99, fundingBuffer: 50, months: 2 },
  { monthlyBurn: 10_000, vaultUsdc: 125_517.98, fundingBuffer: 500, months: 12 },
])("USDC months keep the funding buffer", ({ months, ...input }) => {
  expect(usdcMonths(input)).toBe(months);
});

test("the runway's months add up and the lock keeps the funding buffer in USDC", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 24 }),
      fc.integer({ min: 1, max: 250 }),
      fc.integer({ min: 0, max: 600_000 }),
      fc.integer({ min: 0, max: 5_000 }),
      (months, monthlyBurn, usdcCents, bufferCents) => {
        const input = {
          ...fixture.input,
          months,
          monthlyBurn,
          vaultUsdc: usdcCents / 100,
          fundingBuffer: bufferCents / 100,
        };
        const runway = planRunway(input, fixture.market);
        if (runway.decision.status === "covered" && runway.usdcMonths === months) return;
        expect(runway.usdcMonths + runway.input.months).toBe(months);
        if (runway.usdcMonths > 0) expect(runway.input.vaultUsdc).toBeGreaterThanOrEqual(input.fundingBuffer);
      },
    ),
  );
});

import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { planLock } from "../planner.ts";
import type { LockInput, MarketParameters } from "../planner.ts";

type Case = {
  id: string;
  input?: Partial<LockInput>;
  market?: Partial<MarketParameters>;
  expect: Record<string, unknown>;
};

const read = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), "utf8")) as T;

export const fixture = read<{ input: LockInput; market: MarketParameters }>("fixture");

export function scoreCases(suite: "core" | "held-out") {
  for (const row of read<Case[]>(suite)) {
    test(row.id, () => {
      const decision = planLock({ ...fixture.input, ...row.input }, { ...fixture.market, ...row.market });
      for (const [field, expected] of Object.entries(row.expect)) {
        if (field === "paydays") {
          expect(decision.status).toBe("ready");
          if (decision.status === "ready")
            expect(decision.paydays.map(({ closeLots }) => closeLots)).toEqual(expected);
        } else {
          const actual = Reflect.get(decision, field);
          if (typeof expected === "number") expect(actual).toBeCloseTo(expected, 9);
          else expect(actual).toEqual(expected);
        }
      }
    });
  }
}

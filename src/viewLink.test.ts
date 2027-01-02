import { describe, expect, it, vi } from "vitest";
import { ViewLink } from "./viewLink";

describe("ViewLink", () => {
  it("shows all models at the scale of the largest and passes on how one is turned", () => {
    const link = new ViewLink();
    const view = (reach: number) => ({ reach, setReach: vi.fn(), show: vi.fn() });
    const [small, large] = [view(10), view(80)];
    link.join(small);
    expect(small.setReach).toHaveBeenLastCalledWith(10);
    const leave = link.join(large);
    expect(small.setReach.mock.lastCall![0]).toBeCloseTo(88);
    expect(large.setReach.mock.lastCall![0]).toBeCloseTo(88);
    const turned = { from: [1, 2, 3], at: [0, 0, 0] } as const;
    link.moved(small, turned);
    expect(large.show).toHaveBeenCalledWith(turned);
    expect(small.show).not.toHaveBeenCalled();
    leave();
    expect(small.setReach).toHaveBeenLastCalledWith(10);
  });
});

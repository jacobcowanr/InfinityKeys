import { beforeEach, describe, expect, it, vi } from "vitest";

const insertMock = vi.fn();
const fromMock = vi.fn(() => ({ insert: insertMock }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ from: fromMock })),
}));

import { submitProductFeedback } from "./feedback";

function makeForm(overrides: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.set("rating", "5");
  form.set("primaryUse", "Local AI agents");
  form.set("platform", "macOS");
  form.set("wouldRecommend", "Yes");
  form.set("comment", "Love the local gateway.");
  // formGuard defaults: empty honeypot, timestamp 10s back so the 3-second
  // timing floor passes.
  form.set("website", "");
  form.set("ts", String(Date.now() - 10_000));
  for (const [key, value] of Object.entries(overrides)) {
    form.set(key, value);
  }
  return form;
}

describe("submitProductFeedback", () => {
  beforeEach(() => {
    insertMock.mockReset();
    fromMock.mockClear();
  });

  it("rejects missing or out-of-range star ratings", async () => {
    const res = await submitProductFeedback(makeForm({ rating: "0" }));
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/1 to 5/);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("rejects invalid survey choices", async () => {
    const res = await submitProductFeedback(makeForm({ primaryUse: "Invalid" }));
    expect(res.ok).toBe(false);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("rejects comments over 2000 characters", async () => {
    const res = await submitProductFeedback(makeForm({ comment: "a".repeat(2001) }));
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/2000/);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("inserts valid feedback into product_feedback", async () => {
    insertMock.mockResolvedValue({ error: null });
    const res = await submitProductFeedback(makeForm());
    expect(res.ok).toBe(true);
    expect(fromMock).toHaveBeenCalledWith("product_feedback");
    expect(insertMock).toHaveBeenCalledWith({
      rating: 5,
      primary_use: "Local AI agents",
      platform: "macOS",
      would_recommend: "Yes",
      comment: "Love the local gateway.",
    });
  });

  it("handles Supabase insert errors gracefully", async () => {
    insertMock.mockResolvedValue({ error: { message: "relation does not exist" } });
    const res = await submitProductFeedback(makeForm());
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/Could not save/);
  });

  it("rejects honeypot submissions", async () => {
    const res = await submitProductFeedback(makeForm({ website: "http://spam.example" }));
    expect(res.ok).toBe(false);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("rejects instant (bot) submissions", async () => {
    const res = await submitProductFeedback(makeForm({ ts: String(Date.now()) }));
    expect(res.ok).toBe(false);
    expect(insertMock).not.toHaveBeenCalled();
  });
});

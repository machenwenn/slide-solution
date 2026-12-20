import { describe, expect, it } from "vitest";

import { buildSessionCsv, csvEscape } from "./csv";

describe("csvEscape", () => {
  it("leaves plain values untouched", () => {
    expect(csvEscape("hello")).toBe("hello");
    expect(csvEscape("850")).toBe("850");
  });

  it("quotes values containing commas, quotes or newlines and doubles inner quotes", () => {
    expect(csvEscape("a,b")).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape("line1\nline2")).toBe('"line1\nline2"');
  });
});

describe("buildSessionCsv", () => {
  const input = {
    pin: "123456",
    deckTitle: "Demo, deck",
    exportedAt: "2026-01-01T00:00:00.000Z",
    slides: [
      { id: "s1", position: 1, title: "Q1", type: "pickanswer" },
      { id: "s2", position: 2, title: "Poll", type: "poll" },
    ],
    participants: [
      { displayName: "Alice", score: 850, joinedAt: "2026-01-01T00:00:01.000Z", kickedAt: null },
      {
        displayName: "Bob",
        score: 0,
        joinedAt: "2026-01-01T00:00:02.000Z",
        kickedAt: "2026-01-01T00:05:00.000Z",
      },
    ],
    answers: [
      {
        slideId: "s2",
        participantName: "Bob",
        payloadJson: '{"optionIndex":1}',
        points: 0,
        receivedAt: "2026-01-01T00:01:00.000Z",
      },
      {
        slideId: "s1",
        participantName: "Alice",
        payloadJson: '{"optionIndex":1}',
        points: 850,
        receivedAt: "2026-01-01T00:00:30.000Z",
      },
    ],
  };

  it("emits session metadata with escaped deck title", () => {
    const csv = buildSessionCsv(input);
    expect(csv).toContain("session,pin,123456");
    expect(csv).toContain('session,deck_title,"Demo, deck"');
    expect(csv).toContain("session,exported_at,2026-01-01T00:00:00.000Z");
  });

  it("lists participants sorted by score desc", () => {
    const csv = buildSessionCsv(input);
    const lines = csv.split("\r\n");
    const alice = lines.findIndex((l) => l.startsWith("participants,Alice"));
    const bob = lines.findIndex((l) => l.startsWith("participants,Bob"));
    expect(alice).toBeGreaterThan(-1);
    expect(bob).toBeGreaterThan(-1);
    expect(alice).toBeLessThan(bob);
    expect(lines[alice]).toBe("participants,Alice,850,2026-01-01T00:00:01.000Z,");
  });

  it("emits the kicked_at column, empty for active players and set for kicked ones", () => {
    const csv = buildSessionCsv(input);
    const lines = csv.split("\r\n");
    expect(lines).toContain("participants,display_name,score,joined_at,kicked_at");
    expect(lines.find((l) => l.startsWith("participants,Alice"))).toBe(
      "participants,Alice,850,2026-01-01T00:00:01.000Z,",
    );
    expect(lines.find((l) => l.startsWith("participants,Bob"))).toBe(
      "participants,Bob,0,2026-01-01T00:00:02.000Z,2026-01-01T00:05:00.000Z",
    );
  });

  it("lists answers sorted by receivedAt with joined slide info", () => {
    const csv = buildSessionCsv(input);
    const lines = csv.split("\r\n");
    const aliceAnswer = lines.find((l) => l.startsWith("answers,1,Q1,pickanswer,Alice"));
    const bobAnswer = lines.find((l) => l.startsWith("answers,2,Poll,poll,Bob"));
    expect(aliceAnswer).toBe('answers,1,Q1,pickanswer,Alice,"{""optionIndex"":1}",850,2026-01-01T00:00:30.000Z');
    expect(bobAnswer).toBe('answers,2,Poll,poll,Bob,"{""optionIndex"":1}",0,2026-01-01T00:01:00.000Z');
    expect(aliceAnswer).toBeDefined();
    expect(bobAnswer).toBeDefined();
    expect(lines.indexOf(aliceAnswer ?? "")).toBeLessThan(lines.indexOf(bobAnswer ?? ""));
  });

  it("handles unknown slide ids without crashing", () => {
    const csv = buildSessionCsv({
      ...input,
      answers: [
        {
          slideId: "missing",
          participantName: "Alice",
          payloadJson: "{}",
          points: 0,
          receivedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });
    expect(csv).toContain("answers,,,,Alice");
  });
});

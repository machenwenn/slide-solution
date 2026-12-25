// Pure CSV export builder for a finished (or live) game session.
// Kept in packages/shared so the exact output format is unit-tested and
// identical wherever it is produced. English-only headers (repo rule).

export interface CsvSlideRow {
  id: string;
  position: number;
  title: string;
  type: string;
}

export interface CsvParticipantRow {
  displayName: string;
  score: number;
  joinedAt: string;
  /** ISO timestamp of the last host kick, null when never/again active. */
  kickedAt: string | null;
}

export interface CsvAnswerRow {
  slideId: string;
  participantName: string;
  payloadJson: string;
  points: number;
  receivedAt: string;
}

export interface SessionCsvInput {
  sessionId: string;
  pin: string;
  deckTitle: string;
  exportedAt: string;
  slides: CsvSlideRow[];
  participants: CsvParticipantRow[];
  answers: CsvAnswerRow[];
}

const LEADING_IGNORED = /^[\s\p{Cc}\p{Cf}]*/u;
const CONTROL = /[\p{Cc}\p{Cf}]/u;
const FORMULA_PREFIX = /^[=+\-@＝＋－＠]/u;

export function csvEscape(value: string): string {
  const leading = LEADING_IGNORED.exec(value)?.[0] ?? "";
  const remainder = value.slice(leading.length);
  const unsafe = CONTROL.test(leading) || FORMULA_PREFIX.test(remainder);
  const inert = unsafe ? `'${value}` : value;
  if (/[",\r\n]/.test(inert)) {
    return `"${inert.replace(/"/g, '""')}"`;
  }
  return inert;
}

function row(cells: (string | number)[]): string {
  return cells.map((cell) => {
    if (typeof cell === "number") {
      if (!Number.isFinite(cell)) throw new RangeError("CSV numbers must be finite");
      return String(cell);
    }
    return csvEscape(cell);
  }).join(",");
}

/**
 * Layout: every line is prefixed with its section name so the file stays a
 * single valid CSV table that is trivial to filter/split downstream.
 *
 *   section,key,value            <- session metadata (pin, deck, exported_at)
 *   participants,display_name,score,joined_at,kicked_at
 *   answers,slide_position,slide_title,slide_type,participant,payload,points,received_at
 */
export function buildSessionCsv(input: SessionCsvInput): string {
  const lines: string[] = [];

  lines.push(row(["section", "key", "value"]));
  lines.push(row(["session", "session_id", input.sessionId]));
  lines.push(row(["session", "pin", input.pin]));
  lines.push(row(["session", "deck_title", input.deckTitle]));
  lines.push(row(["session", "exported_at", input.exportedAt]));

  lines.push(row(["participants", "display_name", "score", "joined_at", "kicked_at"]));
  const byName = [...input.participants].sort((a, b) => b.score - a.score);
  for (const p of byName) {
    lines.push(row(["participants", p.displayName, p.score, p.joinedAt, p.kickedAt ?? ""]));
  }

  const slideById = new Map(input.slides.map((s) => [s.id, s]));
  lines.push(
    row([
      "answers",
      "slide_position",
      "slide_title",
      "slide_type",
      "participant",
      "payload",
      "points",
      "received_at",
    ]),
  );
  const answers = [...input.answers].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  for (const a of answers) {
    const slide = slideById.get(a.slideId);
    lines.push(
      row([
        "answers",
        slide?.position ?? "",
        slide?.title ?? "",
        slide?.type ?? "",
        a.participantName,
        a.payloadJson,
        a.points,
        a.receivedAt,
      ]),
    );
  }

  return lines.join("\r\n") + "\r\n";
}

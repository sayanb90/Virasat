import { NextResponse } from "next/server";
import { isResponse, requireSession, whenSaved } from "@/lib/auth/http";
import { isLanguageOn, languageFor, languageOptions } from "@/lib/i18n/languages";
import { isCountryCode } from "@/lib/taxonomy";
import { CYCLE_OPTIONS, MAX_VACATION_DAYS, VACATION_PRESETS } from "@/lib/state/heartbeatMachine";

export async function GET(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  const db = caller.vault;
  return NextResponse.json({
    success: true,
    settings: db.getSettings(),
    onVacation: db.isOnVacation(),
    cycleOptions: CYCLE_OPTIONS,
    vacationPresets: VACATION_PRESETS,
    maxVacationDays: MAX_VACATION_DAYS,
    language: languageFor(caller.user),
    languages: languageOptions(),
  });
}

export async function PATCH(req: Request) {
  return whenSaved(req, change);
}

async function change(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  const db = caller.vault;
  try {
    const body = await req.json();
    const patch: Record<string, unknown> = {};

    // The whole family's language: every email, to everyone, follows it.
    if (body.language !== undefined) {
      if (!isLanguageOn(body.language)) {
        return NextResponse.json({ success: false, error: "That language is not available yet." }, { status: 400 });
      }
      caller.user.language = body.language;
    }

    // Which names the categories have. Notes keep their section ids, so
    // nothing is moved, and the price does not follow it.
    if (body.country !== undefined) {
      if (!isCountryCode(body.country)) {
        return NextResponse.json({ success: false, error: "Please choose a country from the list." }, { status: 400 });
      }
      caller.user.country = body.country;
    }

    if (body.checkInCycleDays !== undefined) {
      const days = Number(body.checkInCycleDays);
      const allowed = CYCLE_OPTIONS.some((o) => o.days === days);
      if (!allowed) {
        return NextResponse.json(
          { success: false, error: "That check-in interval is not one of the available options." },
          { status: 400 }
        );
      }
      patch.checkInCycleDays = days;
    }

    // Vacation is set as a number of days, and ended by passing null. The cap
    // is enforced here rather than only in the UI: a client-side limit is not
    // a limit, and an unbounded pause silently disables the whole product.
    if (body.vacationDays !== undefined) {
      if (body.vacationDays === null) {
        const settings = db.settleVacation();
        return NextResponse.json({ success: true, settings, onVacation: db.isOnVacation() });
      }

      const days = Number(body.vacationDays);
      if (!Number.isFinite(days) || days < 1) {
        return NextResponse.json(
          { success: false, error: "Please choose how long you will be away." },
          { status: 400 }
        );
      }
      if (days > MAX_VACATION_DAYS) {
        return NextResponse.json(
          {
            success: false,
            error: `Vacation mode can be set for at most ${MAX_VACATION_DAYS} days (6 months) at a time. You can extend it again when you are back.`,
          },
          { status: 400 }
        );
      }

      const until = new Date(Date.now() + days * 86_400_000);
      const settings = db.startVacation(until);
      return NextResponse.json({ success: true, settings, onVacation: db.isOnVacation() });
    }

    if (body.witnessesEnabled !== undefined) {
      patch.witnessesEnabled = Boolean(body.witnessesEnabled);
    }

    const settings = db.updateSettings(patch);
    return NextResponse.json({ success: true, settings, onVacation: db.isOnVacation() });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Internal Server Error";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

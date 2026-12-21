export interface ContributionDeadline {
  id: string;
  circleId: string;
  circleName: string;
  amount: number;
  currency: string;
  dueAtIso: string;
  paid: boolean;
}

export interface ReminderPreferences {
  enabled: boolean;
  leadHours: number;
  channels: Array<"push" | "email">;
}

export interface ContributionReminderView extends ContributionDeadline {
  overdue: boolean;
}

export function buildContributionRemindersView(
  deadlines: ContributionDeadline[],
  nowIso = new Date().toISOString(),
): ContributionReminderView[] {
  return [...deadlines]
    .sort((a, b) => a.dueAtIso.localeCompare(b.dueAtIso))
    .map((item) => ({
      ...item,
      overdue: !item.paid && item.dueAtIso < nowIso,
    }));
}

export async function syncReminderPreferences(
  circleId: string,
  preferences: ReminderPreferences,
  syncFn: (payload: { circleId: string; preferences: ReminderPreferences }) => Promise<void>,
): Promise<ReminderPreferences> {
  if (preferences.leadHours < 1) {
    throw new Error("leadHours must be at least 1 hour.");
  }
  await syncFn({ circleId, preferences });
  return preferences;
}

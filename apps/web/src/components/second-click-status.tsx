/** What was not done yet, and how to do it, by the button that is armed. */
const TEXTS = {
  save: 'Noch nichts gespeichert. Klick noch einmal, um trotzdem zu speichern.',
  import: 'Noch nichts importiert. Klick noch einmal, um trotzdem zu importieren.',
} as const;

/**
 * The second click (`useSecondClick`) for a screen reader, whose user would
 * take the first one for done (owner decision 68): a visually hidden line that
 * says so once the button reads „Trotzdem speichern“ or „Trotzdem
 * importieren“. Render it beside the button all the time, since only a region
 * that is there already announces its text, and outside the button and any
 * other live region: it would rename the one and have the other read again.
 */
export function SecondClickStatus({
  armed,
  action,
}: {
  armed: boolean;
  action: keyof typeof TEXTS;
}) {
  return (
    <p className="sr-only" aria-live="polite" data-testid="second-click-status">
      {armed ? TEXTS[action] : null}
    </p>
  );
}

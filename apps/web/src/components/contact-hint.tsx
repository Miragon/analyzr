import { lazy, Suspense } from 'react';

/**
 * The check and its words, a chunk of their own: the review screen is in the entry, which holds
 * neither (the bundle guard). A chunk that is gone (an open page after an update) says so instead
 * of taking the page down or passing for a text without a hint.
 */
const ContactHintText = lazy(() =>
  import('./contact-hint-text').catch(() => ({
    default: ({ className = '' }: { text: string; className?: string }) => (
      <p className={`text-xs text-muted-foreground ${className}`} data-testid="contact-unchecked">
        Ob der Text Kontaktdaten enthält, ließ sich nicht prüfen. Lade die Seite neu.
      </p>
    ),
  })),
);

/**
 * The hint on likely contact data in an agent's text (M6 S7 step 4): „Enthält vermutlich eine
 * E-Mail-Adresse. …“, nothing without a match. For agents' texts only: callers leave out what a
 * human wrote and analyzr's own texts, which quote the models. Checked when the text is shown, so
 * texts stored earlier are covered; it warns and never blocks.
 */
export function ContactHint({
  text,
  className,
}: {
  /** What the agent wrote; several texts joined by line breaks. */
  text: string | null | undefined;
  className?: string;
}) {
  return text ? (
    <Suspense fallback={null}>
      <ContactHintText text={text} {...(className ? { className } : {})} />
    </Suspense>
  ) : null;
}

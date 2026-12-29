import { agentContactHint, personalDataWarnings } from '@analyzr/contracts/personal-data';
import { cn } from 'cn';
import { TriangleAlertIcon } from 'lucide-react';
import { useMemo } from 'react';

/** The body of `ContactHint`, loaded on first use: the check, its words and its look. */
export default function ContactHintText({ text, className }: { text: string; className?: string }) {
  const hint = useMemo(() => agentContactHint(personalDataWarnings(text)), [text]);
  if (hint === null) return null;
  return (
    <p
      role="note"
      className={cn('flex items-start gap-1.5 text-xs text-foreground', className)}
      data-testid="contact-hint"
    >
      <TriangleAlertIcon className="mt-px size-3.5 shrink-0 text-warning" aria-hidden />
      <span>{hint}</span>
    </p>
  );
}

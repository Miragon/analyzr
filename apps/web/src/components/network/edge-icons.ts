import type { NetworkEdgeType } from '@analyzr/client';
import { MailIcon, type LucideIcon } from 'lucide-react';

import { TYPE_ICONS } from '@/components/badges';

/**
 * An edge type's icon in the map's lists, as `TYPE_ICONS` shows a relation type (M5 §4.4); „Im
 * Modell“ a mail between two pools of one file.
 */
export const EDGE_TYPE_ICONS: Readonly<Record<NetworkEdgeType, LucideIcon>> = {
  ...TYPE_ICONS,
  flow: MailIcon,
};

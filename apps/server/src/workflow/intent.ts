export type Intent =
  | 'menu'
  | 'human'
  | 'membership'
  | 'events'
  | 'meeting'
  | 'role_founder'
  | 'role_investor'
  | 'role_member'
  | 'role_explorer'
  | 'greeting'
  | 'unknown';

export interface IntentClassifier {
  classify(text: string): Promise<Intent>;
}

const RULES: [Intent, RegExp][] = [
  ['human', /\b(human|real person|agent|representative|someone|talk to (a |the )?(team|person)|speak to|call me|support|complain|refund|payment (failed|issue|problem)|can'?t (log ?in|access))\b/i],
  ['menu', /\b(main menu|menu|start over|restart|go back|home)\b/i],
  ['meeting', /\b(book|schedule|arrange|set up)\b.*\b(meeting|call|chat|consultation)\b|\b(meeting|consultation) with\b|\bspeak with (the )?team\b/i],
  ['role_founder', /\bi('?m| am)( a| an)? (startup )?(founder|co-?founder|entrepreneur|business owner)\b/i],
  ['role_investor', /\bi('?m| am)( a| an)? (angel )?(investor|vc)\b/i],
  ['role_member', /\bi('?m| am) (already )?(a )?(member|builder|trailblazer)\b/i],
  ['role_explorer', /\b(just )?(exploring|looking around|browsing)\b/i],
  ['membership', /\b(membership|member plans?|plans?|pricing|price|prices|cost|fees?|how much|subscribe|subscription|join|builder|trailblazer|explorer|₹|rs\.?|inr)\b/i],
  ['events', /\b(events?|sessions?|upcoming|register|attend|webinar|meetup|chapter connect|pitch lab)\b/i],
  ['greeting', /^\s*(hi|hello|hey|hola|namaste|good (morning|afternoon|evening))\b[\s!.]*$/i],
];

/** Fast deterministic first pass. Returns 'unknown' when nothing matches. */
export function classifyByRules(text: string): Intent {
  for (const [intent, re] of RULES) if (re.test(text)) return intent;
  return 'unknown';
}

export class RuleIntentClassifier implements IntentClassifier {
  async classify(text: string): Promise<Intent> {
    return classifyByRules(text);
  }
}

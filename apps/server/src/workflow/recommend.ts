import type { Role } from '../types';

/** Deterministic plan recommendation. Never LLM-decided. */
export function recommendPlan(role: Role | undefined, goal: string | undefined): 'explorer' | 'builder' {
  if (role !== 'founder') return 'explorer';
  switch (goal) {
    case 'mentorship':
    case 'pitch':
    case 'growth':
    case 'partnerships':
      return 'builder';
    default:
      return 'explorer';
  }
}

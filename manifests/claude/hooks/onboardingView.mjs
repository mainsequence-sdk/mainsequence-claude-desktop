import { record } from './model.mjs';

/** A step's status in the host's colours: done, failed and in progress; to do and turned off stay dim. */
const KIND = { done: 'success', failed: 'error', in_progress: 'warning' };

/** What the pane holds for this backend and signed-in account, or null: another account's never shows. */
function heldOnboarding(state, account) {
  const held = state.onboarding;
  return held && account && held.account === account && held.backend === state.fields.backend ? held : null;
}
/** The checklist held for this backend and signed-in account, or null. */
export function heldChecklist(state, account) {
  const checklist = heldOnboarding(state, account)?.checklist;
  return Array.isArray(checklist?.steps) ? checklist : null;
}

/**
 * The platform's onboarding checklist on Home, as Command Center's Tutorial card shows it: one step, never the list.
 * While a step is pending it is the current step (the first neither done nor turned off) with "Step N of M", where it
 * is done, its words, its status and the person's buttons: Open in Command Center for a step done there, when the
 * Command Center URL is set, then Mark as done and Turn off. Once every step is done or turned off it is one line
 * with Open in Command Center, where Redo and Turn on are. A read that failed says why at the top, above the step
 * last read if there is one, with Check again.
 */
export function renderTutorial(p, state, actions, account) {
  const { card, row, inline, title, caption, status, badge, buttons, button } = p;
  const held = heldOnboarding(state, account), checklist = heldChecklist(state, account);
  const busy = !!state.onboardingBusy || state.onboardingLoading;
  const refresh = button('tutorial-refresh', state.onboardingLoading ? 'Checking…' : 'Check again', actions.refreshOnboarding, { plain: true, dim: true, available: !busy });
  const failure = held?.error && status('error', `Your onboarding checklist could not be read. ${held.error}`);
  if (!checklist?.steps.length) return failure ? card('Tutorial', [failure], inline([refresh])) : null;
  const commandCenter = String(state.fields.commandCenterUrl || '').trim();
  const control = inline([caption(`${checklist.done} of ${checklist.total} done`), refresh]);
  const step = checklist.steps.find(item => item.key === checklist.currentStepKey);
  if (!step || step.turnedOff || step.status === 'done') {
    return card('Tutorial', [failure, inline([status('success', 'Every step is done or turned off.'),
      commandCenter && button('tutorial-open', 'Open in Command Center', () => actions.onboarding(step?.key || 'tutorial', 'open_command_center'), { plain: true, available: !busy })], { flexWrap: 'wrap' })], control);
  }
  const open = step.place === 'command_center' && commandCenter;
  const press = action => () => actions.onboarding(step.key, action);
  return card('Tutorial', [failure,
    caption([`Step ${step.number} of ${checklist.steps.length}`, step.placeLabel && `↗ ${step.placeLabel}`].filter(Boolean).join(' · '), { weight: 'semibold' }),
    row(`tutorial-step-${step.key}`, [title(step.title), caption(step.description)], [badge(step.label, KIND[step.status])]),
    buttons([
      open && button(`tutorial-${step.key}-open`, 'Open in Command Center', press('open_command_center'), { primary: true, available: !busy }),
      ...(Array.isArray(step.actions) ? step.actions : []).map(item => {
        const { action, label } = record(item), lead = !open && action === 'mark_done';
        return button(`tutorial-${step.key}-${action}`, label, press(action), { primary: lead, plain: !lead, dim: !lead, available: !busy });
      }),
    ])], control);
}

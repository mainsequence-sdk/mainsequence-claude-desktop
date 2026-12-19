import { record } from './model.mjs';

/** A step's status in the host's colours: done, failed and in progress; to do and turned off stay dim. */
const KIND = { done: 'success', failed: 'error', in_progress: 'warning' };

/** The checklist held for this backend and signed-in account, or null: another account's never shows. */
export function heldChecklist(state, account) {
  const held = state.onboarding;
  return held && account && held.account === account && held.backend === state.fields.backend && Array.isArray(held.checklist?.steps) ? held.checklist : null;
}

/**
 * The platform's onboarding checklist on Home: the steps Command Center's Tutorial shows, in its order, under
 * You and Organization, with each step's status and the done count. Devtools gives every step its words, status
 * label, where it is done and the actions it has. A step done in Command Center carries that place above it and,
 * when the Command Center URL is set, Open in Command Center; it is not guided here. Every step has the person's
 * own Mark as done, Turn off, Turn on or Redo. Folded once every step is done or turned off.
 */
export function renderTutorial(p, state, actions, account) {
  const { card, column, row, inline, title, caption, text, badge, buttons, button, toggle } = p;
  const checklist = heldChecklist(state, account);
  if (!checklist?.steps.length) return null;
  const busy = !!state.onboardingBusy || state.onboardingLoading;
  const commandCenter = String(state.fields.commandCenterUrl || '').trim();
  const folded = checklist.settled && !state.expanded.tutorial;
  const control = inline([caption(`${checklist.done} of ${checklist.total} done`),
    checklist.settled && toggle('tutorial', folded ? 'Show steps' : 'Hide steps'),
    button('tutorial-refresh', state.onboardingLoading ? 'Checking…' : 'Check again', actions.refreshOnboarding, { plain: true, dim: true, available: !busy })]);
  if (folded) return card('Tutorial', [caption('Every step is done or turned off.')], control);
  const stepView = step => {
    const current = step.key === checklist.currentStepKey;
    const pending = !step.turnedOff && step.status !== 'done';
    const open = step.place === 'command_center' && pending && commandCenter;
    const press = action => () => actions.onboarding(step.key, action);
    return column([
      step.placeLabel && text(`↗ ${step.placeLabel}`, { size: 'caption', color: 'subtle', weight: 'semibold' }),
      row(`tutorial-step-${step.key}`, [title(`${step.number}. ${step.title}`), caption(step.description)],
        [badge(step.label, step.turnedOff ? undefined : KIND[step.status])]),
      buttons([
        open && button(`tutorial-${step.key}-open`, 'Open in Command Center', press('open_command_center'), { primary: current, plain: !current, available: !busy }),
        ...(Array.isArray(step.actions) ? step.actions : []).map(item => {
          const { action, label } = record(item), lead = current && !open && action === 'mark_done';
          return button(`tutorial-${step.key}-${action}`, label, press(action), { primary: lead, plain: !lead, dim: !lead, available: !busy });
        }),
      ]),
    ], { gap: 0 });
  };
  const scopes = [...new Set(checklist.steps.map(step => step.scope))];
  return card('Tutorial', scopes.flatMap(scope => {
    const steps = checklist.steps.filter(step => step.scope === scope);
    return [caption(steps[0].scopeLabel, { weight: 'semibold' }), ...steps.map(stepView)];
  }), control);
}

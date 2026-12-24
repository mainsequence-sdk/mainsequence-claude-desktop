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

const settledStep = step => step.turnedOff || step.status === 'done';
const mark = step => step.turnedOff ? '–' : { done: '✓', failed: '!', in_progress: '◌' }[step.status] || '○';

/**
 * The platform's onboarding checklist on Home, as the platform sends it: its tutorials, their steps, and the step the
 * person is on. The tutorial of the current step (the first neither done nor turned off) shows its steps, one line each,
 * with the current one open: "Step N of M" of that tutorial, where it is done, its words, its repository, its note, its
 * status and the person's buttons. A step done here in the code assistant also says what to do and what completes it, in
 * the platform's words, with Ask Claude, which drafts that request in Claude's input for the person to send. The other tutorials stay folded under their done counts, and any other step opens on a press, so
 * a done step can be redone and a turned-off one turned on. Every title, status, place and
 * action is the platform's, or its own key made readable: the card has no words of its own for them. Steps
 * this version cannot read are named, never passed over. A read that failed says why at the top, above the checklist
 * last read if there is one, with Check again.
 */
export function renderTutorial(p, state, actions, account) {
  const { card, row, column, inline, title, caption, status, badge, buttons, button, toggle } = p;
  const held = heldOnboarding(state, account), checklist = heldChecklist(state, account);
  const busy = !!state.onboardingBusy || state.onboardingLoading;
  const refresh = button('tutorial-refresh', state.onboardingLoading ? 'Checking…' : 'Check again', actions.refreshOnboarding, { plain: true, dim: true, available: !busy });
  const failure = held?.error && status('error', `Your onboarding checklist could not be read. ${held.error}`);
  const unreadable = checklist?.unreadable > 0 && status('warning', `${checklist.unreadable} more ${checklist.unreadable === 1 ? 'step needs' : 'steps need'} a newer MainSequence plugin. Update it to see ${checklist.unreadable === 1 ? 'it' : 'them'}.`);
  if (!checklist?.steps.length) return failure || unreadable ? card('Tutorial', [failure, unreadable], inline([refresh])) : null;
  const commandCenter = String(state.fields.commandCenterUrl || '').trim();
  const current = checklist.steps.find(step => step.key === checklist.currentStepKey && !settledStep(step));

  const details = (step, position, lead) => {
    const open = step.place === 'command_center' && commandCenter;
    const ask = step.place === 'harness' && !settledStep(step) && step.instructions;
    const press = action => () => actions.onboarding(step.key, action);
    return column([
      caption([position, step.placeLabel && (step.place === 'harness' ? step.placeLabel : `↗ ${step.placeLabel}`)].filter(Boolean).join(' · '), { weight: 'semibold' }),
      row(`tutorial-step-${step.key}`, [title(step.title), step.description && caption(step.description), step.repositoryName && caption(step.repositoryName)],
        [badge(step.label, step.turnedOff ? undefined : KIND[step.status])]),
      step.note && caption(step.note),
      step.place === 'harness' && step.instructions && caption(step.instructions),
      step.place === 'harness' && step.completedWhen && caption(step.completedWhen, { dim: true }),
      buttons([
        open && button(`tutorial-${step.key}-open`, 'Open in Command Center', press('open_command_center'), { primary: lead, plain: !lead, available: !busy }),
        ask && button(`tutorial-${step.key}-ask`, 'Ask Claude', () => actions.askOnboarding(step.key), { primary: lead, plain: !lead, available: !busy }),
        ...(Array.isArray(step.actions) ? step.actions : []).map((item, index) => {
          const { action, label } = record(item), first = lead && !open && !ask && index === 0;
          return button(`tutorial-${step.key}-${action}`, label, press(action), { primary: first, plain: !first, dim: !first, available: !busy });
        }),
      ]),
    ]);
  };
  const stepsOf = tutorial => tutorial.stepKeys.map((key, index) => {
    const step = checklist.steps.find(item => item.key === key);
    if (!step) return null;
    const position = `Step ${index + 1} of ${tutorial.stepKeys.length}`;
    if (step === current) return details(step, position, true);
    const line = button(`tutorial-show-${key}`, `${mark(step)} ${step.title}${step.turnedOff ? ` · ${step.label}` : ''}`, () => actions.toggle(`tutorial-step-${key}`), { plain: true, dim: settledStep(step) });
    return state.expanded[`tutorial-step-${key}`] ? column([line, details(step, position, false)], { gap: 0 }) : line;
  });
  const tutorials = (checklist.tutorials || []).map(tutorial => {
    const name = [`${tutorial.number}.`, tutorial.title].filter(Boolean).join(' '), count = `${tutorial.done} of ${tutorial.total} done`;
    if (current && tutorial.stepKeys.includes(current.key)) return column([inline([title(name), caption(count)]), ...stepsOf(tutorial)]);
    const fold = `tutorial-${tutorial.key ?? 'other'}`;
    return column([toggle(fold, `${name} · ${count}`), ...(state.expanded[fold] ? stepsOf(tutorial) : [])]);
  });
  const settled = !current && commandCenter && button('tutorial-open', 'Open in Command Center', () => actions.onboarding('tutorial', 'open_command_center'), { plain: true, available: !busy });
  return card('Tutorial', [failure, settled, ...tutorials, unreadable], inline([caption(`${checklist.done} of ${checklist.total} done`), refresh]));
}

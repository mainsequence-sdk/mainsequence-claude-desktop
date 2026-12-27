import { clean, record, rows, allOperations, setupKey } from './model.mjs';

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

/** The step the person is on: the platform's current step while it is neither done nor turned off, or null. */
export const currentStep = checklist => checklist?.steps.find(step => step.key === checklist.currentStepKey && !settledStep(step)) || null;
/** A step's tutorial and its place in it, as the platform groups them. */
function placeOf(checklist, step) {
  const tutorial = (checklist.tutorials || []).find(item => item.stepKeys.includes(step.key));
  const keys = tutorial ? tutorial.stepKeys : [step.key], index = keys.indexOf(step.key);
  return { tutorial, keys, index, position: `Step ${index + 1} of ${keys.length}` };
}
const tutorialName = tutorial => [`${tutorial.number}.`, tutorial.title].filter(Boolean).join(' ');
const bullets = (p, items) => (Array.isArray(items) ? items : []).filter(Boolean).map(item => p.caption(`• ${item}`));

/** What devtools found on this computer for a step only it can check, or null. */
const localCheck = (state, step) => step.localCheck && !settledStep(step) && state.onboarding?.check?.stepKey === step.key ? state.onboarding.check : null;
/** The setup of that step's repository while it runs, from any session. */
const runningSetup = (state, check) => check && allOperations(state).find(op => op.status === 'running' && (op.tutorialStep === check.stepKey
  || check.repositoryUid && op.setupTarget === setupKey({ ...state.fields, repositoryUid: check.repositoryUid })));
/** The checks of that step, one line each with what is missing, and how its setup is going. */
function checkLines(p, state, step) {
  if (!step.localCheck || settledStep(step)) return [];
  const check = localCheck(state, step), running = runningSetup(state, check);
  if (!check) return [state.tutorialChecking && p.caption('Checking this computer…'), state.onboarding?.checkError && p.status('error', state.onboarding.checkError)];
  return [p.column(rows(check.items).map(item => p.caption(`${item.done ? '✓' : '○'} ${item.label}${!item.done && item.detail ? ` · ${item.detail}` : ''}`)), { gap: 0 }),
    running ? p.status('warning', running.progress) : state.onboarding.checkError && p.status('error', state.onboarding.checkError)];
}
/** The one thing to press next for that step: set the repository up, or connect the copy that is there. */
function checkButtons(p, state, actions, step, lead, prefix) {
  if (!step.localCheck || settledStep(step)) return [];
  const check = localCheck(state, step), look = { primary: lead, plain: !lead };
  if (runningSetup(state, check)) return [p.button(`${prefix}-${step.key}-setup`, 'Setting up…', () => {}, { ...look, available: false })];
  const next = check?.setup ? 'Set up locally' : check?.connect ? 'Connect this copy' : '';
  return [next && p.button(`${prefix}-${step.key}-setup`, next, () => actions.setUpTutorial(step.key), { ...look, available: !state.tutorialChecking && !state.onboardingBusy }),
    // The section has its own Check again.
    prefix === 'tutorial-card' && p.button(`${prefix}-${step.key}-check`, state.tutorialChecking ? 'Checking…' : 'Check again', actions.checkTutorial, { plain: true, available: !state.tutorialChecking })];
}

/** The step's buttons: open or ask first, then the platform's own actions. `prefix` keeps the card's keys apart from the section's. */
function stepButtons(p, state, actions, step, lead, prefix = 'tutorial') {
  const busy = !!state.onboardingBusy || state.onboardingLoading, press = action => () => actions.onboarding(step.key, action);
  const open = step.place === 'command_center' && String(state.fields.commandCenterUrl || '').trim();
  // A step devtools checks here has its own button: there is no tutorial to follow before the repository is on this computer.
  const check = checkButtons(p, state, actions, step, lead, prefix).filter(Boolean), ask = step.place === 'harness' && !settledStep(step) && !step.localCheck;
  return [
    ...check,
    open && p.button(`${prefix}-${step.key}-open`, 'Open in Command Center', press('open_command_center'), { primary: lead, plain: !lead, available: !busy }),
    ask && p.button(`${prefix}-${step.key}-ask`, 'Ask Claude', () => actions.askOnboarding(step.key), { primary: lead, plain: !lead, available: !busy }),
    ...(Array.isArray(step.actions) ? step.actions : []).map((item, index) => {
      const { action, label } = record(item), first = lead && !open && !ask && !step.localCheck && index === 0;
      return p.button(`${prefix}-${step.key}-${action}`, label, press(action), { primary: first, plain: !first, dim: !first, available: !busy });
    }),
  ].filter(Boolean);
}
/** What to do on a step: the platform's note and, on one done here in Claude, what completes it. How to do that step is
 * the tutorial in its repository, which Claude reads there. */
const stepWords = (p, step) => [step.note && p.caption(step.note), step.place === 'harness' && step.completedWhen && p.caption(step.completedWhen)];
const placeText = step => step.placeLabel && (step.place === 'harness' ? step.placeLabel : `↗ ${step.placeLabel}`);

/**
 * The Tutorials section: the platform's onboarding checklist as the platform sends it, its tutorials, their steps, and
 * the step the person is on. The tutorial of the current step (the first neither done nor turned off) shows its steps,
 * one line each, with the current one open: "Step N of M" of that tutorial, where it is done, its words, what it
 * unlocks, its repository, its status and the person's buttons; the tutorial's introduction stands above its first step.
 * A step done here in the code assistant shows the platform's note and what completes it, with Ask Claude, which drafts
 * a request to continue the tutorial in the step's repository up to that step in Claude's input for the person to send.
 * The other tutorials stay folded under their done counts, and any other step opens on a press, so a done step can be
 * redone and a turned-off one turned on.
 * Every title, status, place and action is the platform's, or its own key made readable: the section has no words of
 * its own for them. Steps this version cannot read are named, never passed over. A read that failed says why at the
 * top, above the checklist last read if there is one, with Check again.
 */
export function renderTutorials(p, state, actions, account) {
  const { card, row, column, inline, title, caption, muted, status, badge, buttons, button, toggle, progress } = p;
  const held = heldOnboarding(state, account), checklist = heldChecklist(state, account);
  const busy = !!state.onboardingBusy || state.onboardingLoading;
  const refresh = button('tutorial-refresh', state.onboardingLoading ? 'Checking…' : 'Check again', actions.refreshOnboarding, { plain: true, dim: true, available: !busy });
  const failure = held?.error && status('error', `Your onboarding checklist could not be read. ${held.error}`);
  const unreadable = checklist?.unreadable > 0 && status('warning', `${checklist.unreadable} more ${checklist.unreadable === 1 ? 'step needs' : 'steps need'} a newer MainSequence plugin. Update it to see ${checklist.unreadable === 1 ? 'it' : 'them'}.`);
  if (!checklist?.steps.length) {
    if (failure || unreadable) return card('Tutorials', [failure, unreadable], inline([refresh]));
    return state.onboardingLoading ? progress('tutorials-loading', 'Loading your tutorials') : card('Tutorials', [muted('MainSequence has no tutorials for this account.')], inline([refresh]));
  }
  const current = currentStep(checklist);
  const details = (step, lead) => {
    const { tutorial, index, position } = placeOf(checklist, step), introduction = record(index === 0 && tutorial?.introduction);
    return column([
      introduction.text && column([caption(introduction.text), ...bullets(p, introduction.points)], { gap: 0 }),
      caption([position, placeText(step)].filter(Boolean).join(' · '), { weight: 'semibold' }),
      row(`tutorial-step-${step.key}`, [title(step.title), step.description && caption(step.description), step.repositoryName && caption(step.repositoryName)],
        [badge(step.label, step.turnedOff ? undefined : KIND[step.status])]),
      Array.isArray(step.unlocks) && step.unlocks.length > 0 && column(bullets(p, step.unlocks), { gap: 0 }),
      ...stepWords(p, step), ...checkLines(p, state, step),
      buttons(stepButtons(p, state, actions, step, lead)),
    ]);
  };
  const stepsOf = tutorial => tutorial.stepKeys.map(key => {
    const step = checklist.steps.find(item => item.key === key);
    if (!step) return null;
    if (step === current) return details(step, true);
    const line = button(`tutorial-show-${key}`, `${mark(step)} ${step.title}${step.turnedOff ? ` · ${step.label}` : ''}`, () => actions.toggle(`tutorial-step-${key}`), { plain: true, dim: settledStep(step) });
    return state.expanded[`tutorial-step-${key}`] ? column([line, details(step, false)], { gap: 0 }) : line;
  });
  const tutorials = (checklist.tutorials || []).map(tutorial => {
    const name = tutorialName(tutorial), count = `${tutorial.done} of ${tutorial.total} done`;
    if (current && tutorial.stepKeys.includes(current.key)) return column([inline([title(name), caption(count)]), ...stepsOf(tutorial)]);
    const fold = `tutorial-${tutorial.key ?? 'other'}`;
    return column([toggle(fold, `${name} · ${count}`), ...(state.expanded[fold] ? stepsOf(tutorial) : [])]);
  });
  const settled = !current && String(state.fields.commandCenterUrl || '').trim() && button('tutorial-open', 'Open in Command Center', () => actions.onboarding('tutorial', 'open_command_center'), { plain: true, available: !busy });
  return card('Tutorials', [failure, settled, ...tutorials, unreadable], inline([caption(`${checklist.done} of ${checklist.total} done`),
    current && state.tutorialMinimized && button('tutorial-to-chat', 'Show in chat', actions.showTutorial), refresh]));
}

/** The footer's "?", as in Command Center: it names the step the person is on while its card is minimized, and is quiet once every step is settled. */
export function renderTutorialMark(ui, state, actions, account) {
  const checklist = heldChecklist(state, account);
  if (!checklist?.steps.length) return null;
  const step = currentStep(checklist), name = step ? clean(step.title) : '';
  return ui.Button({ key: 'mainsequence-tutorial', label: step && state.tutorialMinimized ? `? ${name.length > 36 ? `${name.slice(0, 35).trimEnd()}…` : name}` : '?',
    ...(step ? { variant: 'primary' } : { plain: true, dimColor: true }), onPress: actions.tutorialMark });
}

/**
 * The step card above the composer, on every session and with the pane closed: one step at a time, opened by the
 * footer's "?". It follows the step the person is on; the arrows page through that step's tutorial. It has no focus and
 * covers nothing: Minimize folds it back into the "?", in every session, until the "?" is pressed.
 */
export function renderTutorialCard(p, state, actions, account) {
  const checklist = heldChecklist(state, account), current = currentStep(checklist);
  if (!current || state.tutorialMinimized) return null;
  const { Box, column, inline, title, caption, button } = p;
  const step = checklist.steps.find(item => item.key === state.tutorialStep) || current;
  // The card asks before it changes this computer, as the pane does: the pane may be closed.
  const asking = state.confirmation?.tutorialStep === step.key ? state.confirmation : null;
  const { keys, index } = placeOf(checklist, step), to = offset => keys[index + offset] || '';
  return Box({ key: 'mainsequence-tutorial-card', flexDirection: 'column', gap: 1, paddingX: 1, paddingY: 1, borderStyle: 'round', borderDimColor: true, children: [
    Box({ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 1, children: [
      title(step.title),
      inline([keys.length > 1 && button('tutorial-card-previous', '‹', () => actions.tutorialStep(to(-1)), { plain: true, available: !!to(-1) }),
        keys.length > 1 && button('tutorial-card-next', '›', () => actions.tutorialStep(to(1)), { plain: true, available: !!to(1) }),
        button('tutorial-card-minimize', 'Minimize', actions.minimizeTutorial, { plain: true, dim: true })]) ] }),
    step.description && caption(step.description),
    ...stepWords(p, step), ...checkLines(p, state, step),
    asking && caption(asking.detail),
    Box({ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 1, children: [
      p.buttons(asking ? [button('tutorial-card-confirm', 'Confirm', actions.accept, { primary: true }), button('tutorial-card-cancel', 'Cancel', actions.dismiss, { plain: true })]
        : stepButtons(p, state, actions, step, true, 'tutorial-card')),
      button('tutorial-card-all', 'All tutorials', actions.openTutorials, { plain: true, dim: true })] }),
  ].filter(Boolean) });
}

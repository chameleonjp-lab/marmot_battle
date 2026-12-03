export const PUSH = 500,
  GUARD = 900,
  RETURN = 500,
  RESET = 650,
  REGRIP = 850,
  WINDOW = 120;
const durations = { push: PUSH, guard: GUARD, return: RETURN, recover: RESET, regrip: REGRIP };
export const free = () => ({ mode: 'free', since: 0, due: Infinity });
export const opponentSide = (side) => 1 - side;

export function change(paw, mode, t) {
  Object.assign(paw, { mode, since: t, due: t + (durations[mode] ?? Infinity) });
}

export function resolveContact(match, side, t) {
  const pair = [match.paws[0][side], match.paws[1][opponentSide(side)]];
  const attacker = pair.findIndex((p) => p.mode === 'push' && p.due === t);
  if (attacker < 0) return;
  const defender = 1 - attacker,
    attack = pair[attacker],
    defense = pair[defender];
  if (defense.mode === 'push' && Math.abs(attack.since - defense.since) <= WINDOW) {
    match.emit('clash', attacker, side);
    pair.forEach((p) => change(p, 'recover', t));
  } else if (defense.mode === 'guard' && t < defense.due) {
    change(defense, 'return', t);
    change(attack, 'caught', t);
    match.emit('block', defender, side);
  } else {
    match.score('hit', attacker, side, 1);
    pair.forEach((p) => change(p, 'recover', t));
  }
}

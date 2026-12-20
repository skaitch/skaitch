import { expect, it } from 'vitest';
import { requestNeedsPlan } from '@skaitch/ui/lib/planRelevance';

it.each(['Crée une dalle sur l’emprise du plan', 'Ajoute les portes', 'Trace les cloisons', 'Il manque une porte à droite', 'continue', 'Add the windows', 'Draw the walls'])('attaches the plan to "%s"', text => {
  expect(requestNeedsPlan(text, 'fr', false)).toBe(true);
});

it.each(['Combien de portes ?', 'Liste les pièces avec leur surface', 'Renomme le mur en Mur nord', 'Bonjour', 'What is the project address?', 'Supprime la dalle'])('leaves the plan out of "%s"', text => {
  expect(requestNeedsPlan(text, 'fr', false)).toBe(false);
});

it('keeps the plan for a short reply to a plan answer, not for thanks or a question', () => {
  expect(requestNeedsPlan('oui vas-y', 'fr', true)).toBe(true);
  expect(requestNeedsPlan('oui vas-y', 'fr', false)).toBe(false);
  expect(requestNeedsPlan('merci', 'fr', true)).toBe(false);
  expect(requestNeedsPlan('quel prix ?', 'fr', true)).toBe(false);
});

it('always attaches the plan in languages the words do not cover', () => {
  expect(requestNeedsPlan('Wie viele Türen?', 'de', false)).toBe(true);
});

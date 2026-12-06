// The matching of « Où trouver… ? » (public/js/find-match.js): accents, capitals, Ewe
// letters, plurals and typos don't matter; words that only look alike are not found.
import { describe, it, expect } from 'vitest';
import { normalize, words, queryWords, distance, wordMatch, score } from '../../public/js/find-match.js';

describe('find: matching', () => {
  it('ignores accents, capitals, apostrophes and the Ewe letters', () => {
    expect(normalize('Élevage › Œufs')).toBe('elevage oeufs');
    expect(normalize('l’aliment')).toBe('l aliment');
    expect(normalize('Eʋegbe ɖe ŋɔ')).toBe('evegbe de no');
    expect(words('Vaccins Animaux')).toEqual(['vaccin', 'animau']);
  });

  it('drops the little words, unless nothing else is left', () => {
    expect(queryWords('comment ajouter un site ?')).toEqual(['ajouter', 'site']);
    expect(queryWords('où')).toEqual(['ou']);
  });

  it('forgives one typo, two in a long word, and a swap of two letters', () => {
    expect(distance('vacin', 'vaccin')).toBe(1);
    expect(distance('consanguinitee', 'consanguinite')).toBe(1);
    expect(distance('sitte', 'stite')).toBe(1);
    expect(wordMatch('vacin', 'vaccin')).toBeGreaterThan(0);
    expect(wordMatch('vac', 'vaccin')).toBeGreaterThan(0);
    expect(wordMatch('vacciner', 'vaccin')).toBeGreaterThan(0);
    // Short words: too many look alike.
    expect(wordMatch('mort', 'mot')).toBe(0);
    expect(wordMatch('aliment', 'client')).toBe(0);
  });

  it('puts the entries with every word of the query first', () => {
    const site = [[words('Ajouter un site'), 3]];
    const lot = [[words('Ajouter un lot'), 3]];
    const q = queryWords('ajoute un sitte');
    expect(score(q, site)).toBeGreaterThan(2 * score(q, lot));
    expect(score(queryWords('tracteur'), site)).toBe(0);
  });
});

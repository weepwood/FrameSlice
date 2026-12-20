import {describe,it,expect} from 'vitest';
import {pushHistory} from './useHistory';

describe('pushHistory',()=>{
  it('records every step until the limit',()=>{
    let past:number[]=[];
    for(let i=0;i<100;i++)past=pushHistory(past,i);
    expect(past).toHaveLength(100);
    expect(past[0]).toBe(0);
  });
  it('keeps the starting snapshot reachable once the limit is exceeded',()=>{
    let past:number[]=[];
    for(let i=0;i<500;i++)past=pushHistory(past,i);
    expect(past).toHaveLength(100);
    expect(past[0]).toBe(0);
    expect(past.at(-1)).toBe(499);
    expect(new Set(past).size).toBe(100);
  });
  it('does not mutate the previous stack',()=>{
    const past=[1,2];
    const next=pushHistory(past,3);
    expect(next).toEqual([1,2,3]);
    expect(past).toEqual([1,2]);
  });
});

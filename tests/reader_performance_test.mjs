import test from 'node:test';
import assert from 'node:assert/strict';
import {trimBookMemory,chooseRenderPage} from '../public/reader-performance.mjs';
const record=(id,lastAccess,estimatedBytes=10,persistent=true)=>({book:{sourceUrl:id},lastAccess,estimatedBytes,persistent});
test('persisted cache retains current and most recently accessed books',()=>{const cache=new Map([['a',record('a',1)],['b',record('b',3)],['c',record('c',2)],['d',record('d',4)]]);assert.equal(trimBookMemory(cache,'a',3,100),1);assert.deepEqual([...cache.keys()],['a','b','d']);});
test('aliases count once and are evicted together',()=>{const a=record('a',1),cache=new Map([['a',a],['a-alias',a],['b',record('b',2)]]);assert.equal(trimBookMemory(cache,'b',1,100),2);assert.deepEqual([...cache.keys()],['b']);});
test('session-only copies are not silently discarded',()=>{const cache=new Map([['unsaved',record('unsaved',1,100,false)],['a',record('a',2)],['b',record('b',3)]]);trimBookMemory(cache,'b',1,20);assert.deepEqual([...cache.keys()],['unsaved','b']);});
test('byte budget prunes persisted books without discarding the active one',()=>{const cache=new Map([['a',record('a',1,100)],['b',record('b',2,10)]]);trimBookMemory(cache,'a',3,24);assert.deepEqual([...cache.keys()],['a']);});
test('render queue prioritizes current and closest pages',()=>{assert.equal(chooseRenderPage([2,8,6,5],6),6);assert.equal(chooseRenderPage([8,4],6),4);assert.equal(chooseRenderPage([],6),null);});

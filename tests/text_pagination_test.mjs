import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTextAnchor,resolveOffset,pageExtent,pageTarget} from '../public/text-pagination.mjs';
test('reading anchors retain block identity, character offset and quote',()=>assert.deepEqual(normalizeTextAnchor({blockId:'import-block-9',offset:41,quote:'the original passage',fraction:.4}),{blockId:'import-block-9',offset:41,quote:'the original passage',fraction:.4}));
test('bad anchor input is rejected or bounded',()=>{assert.equal(normalizeTextAnchor({blockId:''}),null);assert.deepEqual(normalizeTextAnchor({blockId:'p1',offset:-1,quote:'x'.repeat(100),fraction:2}),{blockId:'p1',offset:0,quote:'x'.repeat(64),fraction:1});});
test('unique quoted text recovers a moved source offset',()=>assert.equal(resolveOffset('New prefix. The passage continues.',{offset:0,quote:'The passage'}),12));
test('ambiguous quotes never guess a different occurrence',()=>assert.equal(resolveOffset('repeat again repeat',{offset:4,quote:'repeat'}),4));
test('screen extent rounds partial last column to complete screen',()=>{assert.equal(pageExtent(1001,400),1200);assert.equal(pageExtent(1200.2,400),1200);assert.equal(pageExtent(0,400),400);});
test('page turns align and clamp to actual generated extent',()=>{assert.equal(pageTarget(400,400,1200,1),800);assert.equal(pageTarget(800,400,1200,1),800);assert.equal(pageTarget(0,400,1200,-1),0);assert.equal(pageTarget(399,400,1200,-1),0);});

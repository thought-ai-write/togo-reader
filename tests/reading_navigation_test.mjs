import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAnchor, resolveTextOffset, screenTurnTop, lineAwareTurn, recordJump, traverseJump } from '../public/reading-navigation.mjs';
const anchor=(page,quote='',offset=0)=>({page,kind:'text',paragraph:0,offset,quote,fraction:0,inset:0});
test('screen turn uses the viewport height with one line overlap',()=>assert.equal(screenTurnTop(400,600,3000,1,30),970));
test('screen turns clamp at document ends',()=>{assert.equal(screenTurnTop(100,600,3000,-1,30),0);assert.equal(screenTurnTop(2900,600,3000,1,30),3000);});
test('screen turns scale with viewport size',()=>assert.equal(screenTurnTop(0,800,3000,1,30),770));
test('invalid page anchor is rejected',()=>assert.equal(normalizeAnchor(anchor(500),40),null));
test('anchor fields are bounded',()=>{const a=normalizeAnchor({...anchor(1,'x'.repeat(200),-10),fraction:5,inset:5000});assert.equal(a.quote.length,80);assert.equal(a.offset,0);assert.equal(a.fraction,1);assert.equal(a.inset,1000);});
test('unique quote resolves after text re-extraction',()=>assert.equal(resolveTextOffset('New prefix: the original passage',anchor(1,'the original passage',0)),12));
test('ambiguous quote uses prior offset',()=>assert.equal(resolveTextOffset('one two one two',anchor(1,'one',4)),4));
test('original position remains intact for a page jump',()=>{const h=recordJump(null,anchor(4,'old',3),anchor(9));assert.equal(h.back[0].quote,'old');assert.equal(h.forward.length,0);});
test('back then forward restores positions',()=>{const h=recordJump(null,anchor(4,'old',3),anchor(9));const back=traverseJump(h,anchor(9,'new',8),-1);assert.equal(back.target.page,4);assert.equal(back.target.offset,3);const forward=traverseJump(back.history,back.target,1);assert.equal(forward.target.page,9);assert.equal(forward.target.offset,8);});
test('new jump clears the forward stack',()=>{const h=recordJump({back:[],forward:[anchor(10)]},anchor(4),anchor(7));assert.equal(h.forward.length,0);});
test('jump history is bounded',()=>{const h=recordJump({back:Array.from({length:80},(_,i)=>anchor(i+1))},anchor(100),anchor(200));assert.equal(h.back.length,40);});
test('invalid persisted history does not crash',()=>assert.equal(recordJump({back:{},forward:'broken'},anchor(1),anchor(2)).back.length,1));

test('next turn aligns to the first line not completely displayed',()=>assert.equal(lineAwareTurn(0,600,3000,1,[{top:565,bottom:595,kind:'line'},{top:600,bottom:630,kind:'line'}]),549));
test('next turn keeps a normal illustration together',()=>assert.equal(lineAwareTurn(0,600,3000,1,[{top:430,bottom:690,kind:'figure'}]),414));
test('oversized illustration permits progress without skipping content',()=>assert.equal(lineAwareTurn(0,600,3000,1,[{top:18,bottom:1000,kind:'figure'}]),574));
test('previous turn chooses a line boundary within a screen',()=>assert.equal(lineAwareTurn(600,600,3000,-1,[{top:55,bottom:80,kind:'line'},{top:90,bottom:115,kind:'line'}]),39));
test('line-aware turns stay within document limits',()=>assert.equal(lineAwareTurn(2900,600,3000,1,[]),3000));

test('reading anchors preserve valid layout-scoped book metadata',()=>{
  const position={start:1,end:6,column:2,layout:'wide'};
  assert.deepEqual(normalizeAnchor({page:2,kind:'text',paragraph:0,offset:10,bookPosition:position},20).bookPosition,position);
});
test('malformed book metadata does not invalidate source anchor',()=>{
  const anchor=normalizeAnchor({page:2,kind:'text',paragraph:0,offset:10,bookPosition:{start:-1,end:6,column:2,layout:'wide'}},20);
  assert.equal(anchor.page,2);assert.equal(anchor.bookPosition,undefined);
});

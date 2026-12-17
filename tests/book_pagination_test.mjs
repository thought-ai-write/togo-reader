import test from 'node:test';
import assert from 'node:assert/strict';
import {bookWindow,bookColumn,columnForRect,normalizeBookPosition,restoreBookColumn} from '../public/book-pagination.mjs';
test('window includes the requested source page',()=>assert.deepEqual(bookWindow(8,381),{start:7,end:12}));
test('last source window is truncated at document end',()=>assert.deepEqual(bookWindow(381,381),{start:379,end:381}));
test('small documents need only one window',()=>assert.deepEqual(bookWindow(1,3),{start:1,end:3}));
test('invalid document length yields no window',()=>assert.deepEqual(bookWindow(1,0),{start:0,end:0}));
test('page requests are bounded',()=>assert.deepEqual(bookWindow(999,10),{start:7,end:10}));
test('generated columns align to a whole screen',()=>assert.equal(bookColumn(783,400,1600),800));
test('final reading column clamps to the actual scroll limit',()=>assert.equal(bookColumn(1600,400,1470),1470));
test('source text rectangle resolves within the correct column',()=>assert.equal(columnForRect({left:420},{left:20},800,400,1800),1200));
test('invalid width never causes an unbounded position',()=>assert.equal(bookColumn(200,0,300),0));

const saved={start:1,end:6,column:3,layout:'desktop-19px'};
test('same-layout resume restores the exact generated column',()=>assert.equal(restoreBookColumn(saved,{start:1,end:6,layout:'desktop-19px'},400,2000),1200));
test('changed dimensions or typography defer to the source anchor',()=>assert.equal(restoreBookColumn(saved,{start:1,end:6,layout:'mobile-19px'},400,2000),null));
test('a different source window never reuses a local column index',()=>assert.equal(restoreBookColumn(saved,{start:7,end:12,layout:'desktop-19px'},400,2000),null));
test('out-of-range saved columns defer to text position',()=>assert.equal(restoreBookColumn(saved,saved,400,800),null));
test('invalid generated column metadata is rejected',()=>assert.equal(normalizeBookPosition({...saved,column:-1}),null));

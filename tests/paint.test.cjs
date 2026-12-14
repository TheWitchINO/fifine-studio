const assert=require('node:assert/strict');
const test=require('node:test');
const {draw,empty,tween}=require('../ui/paint.js');
const red=[255,0,0],blue=[0,0,255];
test('continuous and reversible strokes across the full width',()=>{
  const base=empty();
  const line=draw(base,'line',0,20,red,blue,1,100);
  assert.equal(line.filter(c=>c[0]).length,21);
  assert.deepEqual(base,empty());
  assert.deepEqual(draw(line,'erase',20,0,red,blue,1,100),base);
});
test('connected fill stays inside a rectangle, without row wrap',()=>{
  const border=draw(empty(),'rect',0,67,red,blue,1,100);
  const filled=draw(border,'bucket',22,22,blue,red,1,100);
  assert.equal(filled.filter(p=>p[2]).length,6);
  assert.deepEqual(filled[20],[0,0,0]);
});
test('blend, gradient, and in-between frames preserve endpoints',()=>{
  const gradient=draw(empty(),'gradient',0,20,red,blue,1,100);
  assert.deepEqual(gradient[0],red);assert.deepEqual(gradient[125],blue);
  assert.deepEqual(gradient[10],[128,0,128]);
  assert.deepEqual(draw(empty(),'paint',0,0,blue,red,3,50)[22],[0,0,128]);
  const frames=tween(empty(),gradient,3);
  assert.equal(frames.length,3);assert.deepEqual(frames[1][0],[128,0,0]);
});

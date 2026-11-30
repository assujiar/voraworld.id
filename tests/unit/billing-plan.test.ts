import {describe,it,expect} from 'vitest'
import {basisPoints,billingBalances} from '@/lib/billing-plan'
describe('billing milestones',()=>{
 it('converts percentages to exact integer basis points',()=>{
  expect(['33.33','33.33','33.34'].map(basisPoints).reduce((a,b)=>a+b,0)).toBe(10000)
  expect(basisPoints('50')).toBe(5000)
  expect(basisPoints('0.01')).toBe(1)
 })
 it('rejects invalid, rounded or out-of-range percentages',()=>{
  for(const value of ['0','-1','100.01','33.333','NaN','1e2','']) expect(()=>basisPoints(value)).toThrow()
 })
 it('does not subtract an advance twice',()=>{
  expect(billingBalances(10000000,{billed:5000000,draft:0,paid:5000000,outstanding:0})).toEqual({unbilled:5000000,unallocated:5000000,remaining:5000000})
  expect(billingBalances(10000000,{billed:5000000,draft:5000000,paid:2000000,outstanding:3000000})).toEqual({unbilled:5000000,unallocated:0,remaining:8000000})
  expect(billingBalances(10000000,{billed:10000000,draft:0,paid:10000000,outstanding:0}).remaining).toBe(0)
 })
})

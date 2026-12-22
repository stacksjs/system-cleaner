import { describe, expect, it } from 'bun:test'
import { computeCheckboxRange } from '../resources/lib/table-selection'

function makeBoxes(states: Array<boolean | 'disabled'>) {
  return states.map((state, idx) => ({
    id: idx,
    checked: state === true,
    disabled: state === 'disabled',
  }))
}

describe('computeCheckboxRange', () => {
  it('selects downward across unchecked rows between anchor and target', () => {
    const boxes = makeBoxes([true, false, false, false, true])
    const res = computeCheckboxRange(boxes, boxes[0], boxes[4], true)
    expect(res.map(b => b.id)).toEqual([1, 2, 3])
  })

  it('selects upward from a later anchor to an earlier target', () => {
    const boxes = makeBoxes([true, false, false, false, true])
    const res = computeCheckboxRange(boxes, boxes[4], boxes[0], true)
    expect(res.map(b => b.id)).toEqual([1, 2, 3])
  })

  it('includes anchor when target flips the range to match desired state', () => {
    const boxes = makeBoxes([false, false, false, true])
    const res = computeCheckboxRange(boxes, boxes[0], boxes[3], true)
    expect(res.map(b => b.id)).toEqual([0, 1, 2])
  })

  it('unchecks rows when target is unchecked with Shift', () => {
    const boxes = makeBoxes([true, true, false, true, false])
    const res = computeCheckboxRange(boxes, boxes[0], boxes[4], false)
    expect(res.map(b => b.id)).toEqual([0, 1, 3])
  })

  it('skips disabled checkboxes inside the range', () => {
    const boxes = makeBoxes([true, 'disabled', false, 'disabled', true])
    const res = computeCheckboxRange(boxes, boxes[0], boxes[4], true)
    expect(res.map(b => b.id)).toEqual([2])
  })

  it('returns empty when anchor is missing, equal to target, or outside the visible list', () => {
    const boxes = makeBoxes([false, false, false])
    const detached = { id: 99, checked: false, disabled: false }
    expect(computeCheckboxRange(boxes, null, boxes[1], true)).toEqual([])
    expect(computeCheckboxRange(boxes, boxes[1], boxes[1], true)).toEqual([])
    expect(computeCheckboxRange(boxes, detached, boxes[2], true)).toEqual([])
  })
})

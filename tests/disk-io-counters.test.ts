import { expect, test } from 'bun:test'
import { parseIoCounters } from '../packages/monitor/src/disk-io'

test('keeps each physical disk paired with its own cumulative counters', () => {
  const report = `+-o IOBlockStorageDriver <class IOBlockStorageDriver>
  | {"Statistics" = {"Bytes (Read)"=1200,"Bytes (Write)"=3400}}
  +-o media {"BSD Name" = "disk0"}
+-o IOBlockStorageDriver <class IOBlockStorageDriver>
  | {"Statistics" = {"Bytes (Read)"=5600,"Bytes (Write)"=7800}}
  +-o media {"BSD Name" = "disk2"}
+-o IOBlockStorageDriver <class IOBlockStorageDriver>
  | {"Statistics" = {"Bytes (Read)"=0,"Bytes (Write)"=0}}
  +-o media {"BSD Name" = "disk3"}`
  expect([...parseIoCounters(report)]).toEqual([
    ['disk0', { read: 1200, write: 3400 }],
    ['disk2', { read: 5600, write: 7800 }],
  ])
  expect(parseIoCounters('').size).toBe(0)
})

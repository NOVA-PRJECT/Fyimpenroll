const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')

test('Xcode simple-plist adapter can still read and write XML property lists', () => {
  const plist = createRequire(require.resolve('xcode'))('simple-plist')
  const data = { name: 'FYIMP', count: 2, flags: [true, false] }
  assert.deepEqual(plist.parse(plist.stringify(data)), data)
})

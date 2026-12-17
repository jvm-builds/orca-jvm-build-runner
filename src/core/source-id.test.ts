import { assert, test } from 'orca/testing'
import { findSource, sourceId } from './source-id'

const shop = (body = '') => `package com.example.shop;\n\npublic class OrderService {\n${body}}\nrecord Line(int price) {}\n`
const FILES: Record<string, string> = {
  'orders/src/com/example/shop/OrderService.java': shop(),
  'billing/src/com/example/shop/OrderService.java': shop(),
  'other/src/com/example/other/OrderService.java': 'package com.example.other;\nclass OrderService {}\n',
  'odd/OrderService.java': shop('  int odd;\n')
}
const PATHS = Object.keys(FILES)
const find = (text: string, opened: string | null = null) => findSource(PATHS, sourceId(text), (path) => FILES[path] ?? null, opened)

test('says what is in a file', () => {
  const { hash, ...id } = sourceId(shop())
  assert.deepEqual(id, { package: 'com.example.shop', types: ['OrderService', 'Line'] })
  assert.equal(sourceId(shop().replace(/\n/g, '\r\n')).hash, hash)
  assert.equal(sourceId('class A {}').package, '')
})

test('finds the file with the same text, whatever its folder', () => {
  assert.equal(find(shop('  int odd;\n')), PATHS[3])
  assert.equal(find(FILES[PATHS[2]]), PATHS[2])
})

test('of copies in several modules, the one opened last', () => {
  assert.equal(find(shop()), PATHS[0])
  assert.equal(find(shop(), PATHS[1]), PATHS[1])
})

test('with changes that are not saved, goes by the class', () => {
  assert.equal(find(shop('  int fresh;\n')), PATHS[0])
  assert.equal(find(shop('  int fresh;\n'), PATHS[1]), PATHS[1])
  assert.equal(find('package com.example.gone;\nclass OrderService {}'), null)
  assert.equal(find('package com.example.shop;'), null)
})

import { assert, test } from 'orca/testing'
import { classOf, completeName, filesNamed, filesOfFrame, isComplete, isOtherCode, lineOfClass, offerFiles, parsePlace } from './java-files'

const PATHS = [
  'orders/src/main/java/com/example/shop/OrderService.java',
  'billing/src/main/java/com/example/billing/OrderService.java',
  'orders/src/main/java/com/example/shop/MyOrderService.java'
]

test('reads the place of a breakpoint, by class or by file', () => {
  assert.deepEqual(parsePlace(' OrderService:42 '), { name: 'OrderService', line: 42 })
  assert.deepEqual(parsePlace('com.example.shop.OrderService:7'), { name: 'com.example.shop.OrderService', line: 7 })
  assert.deepEqual(parsePlace('src\\main\\java\\OrderService.java:7'), { name: 'src/main/java/OrderService', line: 7 })
  for (const wrong of ['OrderService', 'OrderService:', 'OrderService:0', ':42', 'OrderService:x']) assert.equal(parsePlace(wrong), null)
})

test('finds the files of a name, whole names only', () => {
  assert.deepEqual(filesNamed(PATHS, 'OrderService'), PATHS.slice(0, 2))
  assert.deepEqual(filesNamed(PATHS, 'com.example.shop.OrderService'), PATHS.slice(0, 1))
  assert.deepEqual(filesNamed(PATHS, 'billing/OrderService'), PATHS.slice(1, 2))
  assert.deepEqual(filesNamed(PATHS, 'Order'), [])
  assert.deepEqual(filesNamed(['shop-1.0/Order.java', 'Order.java'], 'shop-1.0/Order'), ['shop-1.0/Order.java'])
})

test('reads the class of a file from its package line', () => {
  assert.equal(classOf('odd/folder/Shop.java', '/* package wrong; */\n// package wrong;\n\npackage com.example.shop;\nclass Shop {}'), 'com.example.shop.Shop')
  assert.equal(classOf('Shop.java', 'class Shop { String text = "package wrong;"; }'), 'Shop')
})

test('finds the file of a line of the stack, nested classes included', () => {
  assert.deepEqual(filesOfFrame(PATHS, 'com.example.shop.OrderService$1', 'OrderService.java'), PATHS.slice(0, 1))
  assert.deepEqual(filesOfFrame(PATHS, 'org.library.OrderService', 'OrderService.java'), [])
  assert.deepEqual(filesOfFrame(PATHS, 'com.example.shop.OrderService', null), [])
})

test('sees that the app runs other code than the file, by the names of the variables', () => {
  const text = 'class Shop { int total(Order order) { int price = 1; return price; } }'
  assert.equal(isOtherCode(text, 'total', ['this', 'order', 'price']), false)
  assert.equal(isOtherCode(text, 'total', ['this', 'order', 'discount']), true)
  // Written by a tool, or by the compiler.
  assert.equal(isOtherCode(text, 'equals', ['this', 'o', 'other']), false)
  assert.equal(isOtherCode(text, 'total', ['this', 'this$1']), false)
})

test('offers files for what is typed, names that start with it first', () => {
  assert.deepEqual(offerFiles(PATHS, 'ord'), [PATHS[1], PATHS[0], PATHS[2]])
  assert.deepEqual(offerFiles(PATHS, 'billing/Ord'), [PATHS[1]])
  assert.deepEqual(offerFiles(PATHS, 'OrderService:4').length, 3)
  assert.deepEqual(offerFiles(PATHS, ' '), [])
})

test('completes a name, then knows there is nothing left to complete', () => {
  const [orders, , mine] = PATHS as [string, string, string]
  assert.equal(completeName([mine], mine, 'myor'), 'MyOrderService')
  assert.equal(completeName(PATHS, orders, 'OrderService'), orders)
  // A path stays a path: its name alone can mean several files.
  assert.equal(completeName([orders], orders, 'orders/src/main/java/com/example/shop/OrderService'), orders)
  for (const typed of ['MyOrderService', 'MyOrderService:', ' MyOrderService.java: ']) assert.equal(isComplete(typed, 'MyOrderService'), true)
  for (const typed of ['myorderservice:', 'MyOrder', 'MyOrderService:4']) assert.equal(isComplete(typed, 'MyOrderService'), false)
  assert.equal(isComplete(orders.replace('.java', ':'), orders), true)
})

test('finds the line where the class of a file starts', () => {
  assert.equal(lineOfClass('a/Order.java', 'package a;\n/**\n * The class Order of a shop.\n */\n// class Order\npublic final class Order {\n'), 6)
  assert.equal(lineOfClass('a/Order.java', 'class OrderLine {}\nrecord Order(int id) {}\n'), 2)
  assert.equal(lineOfClass('a/package-info.java', 'package a;\n'), 1)
})

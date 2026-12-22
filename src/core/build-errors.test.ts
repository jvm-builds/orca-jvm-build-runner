import { assert, test } from 'orca/testing'
import { compileErrors, failureReason } from './build-errors'

const GRADLE = `> Task :orders:compileJava FAILED
/w/shop/orders/src/main/java/shop/orders/OrderService.java:42: error: cannot find symbol
        return totl;
               ^
  symbol:   variable totl
/w/shop/orders/src/main/java/shop/orders/OrderService.java:42: error: cannot find symbol
1 error

FAILURE: Build failed with an exception.

* What went wrong:
Execution failed for task ':orders:compileJava'.
> Compilation failed; see the compiler error output for details.

* Try:
> Run with --stacktrace option to get the stack trace.

BUILD FAILED in 2s`

const MAVEN = `[INFO] BUILD FAILURE
[ERROR] COMPILATION ERROR :
[ERROR] /w/shop/src/main/java/shop/orders/OrderService.java:[42,16] cannot find symbol
[ERROR] Failed to execute goal org.apache.maven.plugins:maven-compiler-plugin:3.13.0:compile (default-compile) on project orders: Compilation failure
[ERROR]
[ERROR] To see the full stack trace of the errors, re-run Maven with the -e switch.
[ERROR] -> [Help 1]`

test('compile errors of javac, Maven and Kotlin, each once', () => {
  assert.deepEqual(compileErrors(GRADLE), ['/w/shop/orders/src/main/java/shop/orders/OrderService.java:42: cannot find symbol'])
  assert.deepEqual(compileErrors(MAVEN), ['/w/shop/src/main/java/shop/orders/OrderService.java:42: cannot find symbol'])
  assert.deepEqual(compileErrors('e: file:///w/shop/src/main/kotlin/shop/Order.kt:7:13 Unresolved reference: totl\ne: /w/shop/src/Stock.kt: (3, 1): Expecting member'), [
    '/w/shop/src/main/kotlin/shop/Order.kt:7: Unresolved reference: totl',
    '/w/shop/src/Stock.kt:3: Expecting member'
  ])
  assert.deepEqual(compileErrors('BUILD SUCCESSFUL'), [])
})

test("Gradle's What went wrong, Maven's errors without its help", () => {
  assert.equal(failureReason(GRADLE), "Execution failed for task ':orders:compileJava'.\n> Compilation failed; see the compiler error output for details.")
  assert.equal(failureReason(MAVEN), '[ERROR] Failed to execute goal org.apache.maven.plugins:maven-compiler-plugin:3.13.0:compile (default-compile) on project orders: Compilation failure')
  const tests = ['[INFO] BUILD FAILURE', '[ERROR] Tests run: 2, Failures: 0, Errors: 1, Skipped: 0', '[ERROR] Errors: ', '[ERROR]   CartTest.discount:8 » IllegalState too much: 100',
    '[ERROR] Failed to execute goal org.apache.maven.plugins:maven-surefire-plugin:3.2.5:test (default-test) on project cart: ', '[ERROR] Please refer to /w/target/surefire-reports for the individual test results.', '[ERROR] -> [Help 1]'].join('\n')
  assert.equal(failureReason(tests), '[ERROR] Failed to execute goal org.apache.maven.plugins:maven-surefire-plugin:3.2.5:test (default-test) on project cart:')
  assert.equal(failureReason('all good'), '')
})

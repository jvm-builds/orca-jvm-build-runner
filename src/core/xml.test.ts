import { assert, test } from 'orca/testing'
import { allAt, parseXml, textAt } from './xml'

test('reads elements and their text, whatever is around them', () => {
  const root = parseXml(`<?xml version="1.0"?>
    <!DOCTYPE project>
    <!-- <modules><module>old</module></modules> -->
    <project xmlns="http://maven.apache.org/POM/4.0.0" note="a > b">
      <name>Fish &amp; chips &#x2713; &unknown;</name>
      <modules><module> app </module><module>lib</module></modules>
      <empty/><parent><relativePath /></parent>
      <code><![CDATA[<a> & <b>]]></code>
    </project>`)!
  assert.equal(root.name, 'project')
  assert.equal(textAt(root, 'name'), 'Fish & chips ✓ &unknown;')
  assert.deepEqual(allAt(root, 'modules', 'module').map((one) => one.text.trim()), ['app', 'lib'])
  assert.deepEqual([textAt(root, 'empty'), textAt(root, 'parent', 'relativePath'), textAt(root, 'parent', 'version')], ['', '', null])
  assert.equal(textAt(root, 'code'), '<a> & <b>')
})

test('a file cut short gives what is there; one without elements gives nothing', () => {
  assert.equal(textAt(parseXml('<project><artifactId>shop</artifactId><buil')!, 'artifactId'), 'shop')
  // A closing tag nobody opened, or forgotten ones in between.
  assert.equal(textAt(parseXml('<a></x><b><c>1</b><d>2</d></a>')!, 'd'), '2')
  assert.equal(parseXml('not xml'), null)
})

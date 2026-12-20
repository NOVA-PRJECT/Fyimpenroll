const { transform } = require('lightningcss')

// Render the same scoped selectors and class mappings used by the dashboard.
module.exports = function (source) {
  const { code, exports } = transform({
    filename: this.resourcePath, code: Buffer.from(source), cssModules: true,
  })
  const classes = Object.fromEntries(Object.entries(exports).map(([key, entry]) => [key, entry.name]))
  return `const style = document.createElement('style')
    style.textContent = ${JSON.stringify(code.toString())}
    document.head.append(style)
    export default ${JSON.stringify(classes)}`
}

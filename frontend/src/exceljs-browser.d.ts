// The browser distribution supports in-memory workbooks without Node's stream readers.
declare module 'exceljs/dist/exceljs.min.js' {
  const ExcelJS: Pick<typeof import('exceljs'), 'Workbook'>
  export default ExcelJS
}

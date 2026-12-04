const { parseInvestmentPdf, InvestmentPdfError } = require('./investment-pdf');

process.once('message', async bytes => {
  try {
    const report = await parseInvestmentPdf(Buffer.from(bytes));
    if (Buffer.byteLength(JSON.stringify(report)) > 140_000) return process.send({message:'O relatório tem registros demais para esta importação.'});
    process.send({report});
  } catch (error) {
    process.send({message:InvestmentPdfError && error instanceof InvestmentPdfError ? error.message : null});
  }
});

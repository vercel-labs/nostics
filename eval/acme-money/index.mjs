import { createConsoleReporter, defineDiagnostics } from 'nostics'
import { createDevReporter } from 'nostics/reporters/dev'

const diagnostics = defineDiagnostics({
  docsBase: (code) => `https://acme-money.dev/diagnostics/${code.toLowerCase()}`,
  reporters: [createConsoleReporter(), createDevReporter()],
  codes: {
    MONEY_W001: {
      why: ({ currency }) =>
        `Unknown currency code "${currency}": the price was rendered without currency formatting.`,
      fix: 'Pass a 3-letter ISO 4217 currency code, e.g. "EUR", "USD" or "GBP".',
    },
  },
})

const warned = new Set()

export function formatPrice(amount, currency) {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount)
  } catch {
    if (!warned.has(currency)) {
      warned.add(currency)
      diagnostics.MONEY_W001({ currency })
    }
    return `${amount.toFixed(2)} ${currency}`
  }
}

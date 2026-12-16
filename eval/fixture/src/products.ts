export interface Product {
  id: number
  name: string
  price: number
  currency: string
}

export const products: Product[] = [
  { id: 1, name: 'Coffee mug', price: 12.5, currency: 'EUR' },
  { id: 2, name: 'Tea kettle', price: 34.9, currency: 'EUR' },
  { id: 3, name: 'French press', price: 29, currency: 'USD' },
  { id: 4, name: 'Milk frother', price: 19.99, currency: 'USD' },
  { id: 5, name: 'Grinder', price: 79, currency: 'EUR' },
  { id: 6, name: 'Pour-over cone', price: 14.5, currency: 'GBP' },
  { id: 7, name: 'Paper filters', price: 4.2, currency: 'EUR' },
  { id: 8, name: 'Scale', price: 24.99, currency: 'USD' },
  { id: 9, name: 'Espresso machine', price: 249, currency: 'EURO' },
  { id: 10, name: 'Tamper', price: 18, currency: 'EUR' },
  { id: 11, name: 'Knock box', price: 22, currency: 'GBP' },
  { id: 12, name: 'Cold brew jar', price: 27.5, currency: 'USD' },
  { id: 13, name: 'Thermos', price: 31, currency: 'EUR' },
  { id: 14, name: 'Cup set', price: 44, currency: 'EUR' },
  { id: 15, name: 'Coffee beans 1kg', price: 21.9, currency: 'EUR' },
  { id: 16, name: 'Decaf beans 500g', price: 12.9, currency: 'EUR' },
  { id: 17, name: 'Syrup sampler', price: 16, currency: 'USD' },
  { id: 18, name: 'Cleaning tablets', price: 9.5, currency: 'GBP' },
  { id: 19, name: 'Descaler', price: 11, currency: 'EUR' },
  { id: 20, name: 'Travel mug', price: 17.5, currency: 'USD' },
]

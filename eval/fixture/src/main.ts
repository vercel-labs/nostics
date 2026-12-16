import { formatPrice } from '@acme/money'
import { products } from './products'

const app = document.querySelector<HTMLDivElement>('#app')!

const list = document.createElement('ul')
for (const product of products) {
  const item = document.createElement('li')
  item.textContent = `${product.name}: ${formatPrice(product.price, product.currency)}`
  list.append(item)
}

app.append(list)

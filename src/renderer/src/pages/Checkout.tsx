import Receipt, { type ReceiptItem } from '../components/Receipt'
import { useEffect, useRef, useState } from 'react'
import posIcon from '../assets/pos-icon.png'
import {
  ScanBarcode,
  Search,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  UserRound,
  Package
} from 'lucide-react'
import '../assets/checkout.css'

interface CheckoutProps {
  cashierName: string
  onLogout: () => void
}

interface CheckoutProduct {
  id: string
  internal_code: string
  barcode: string | null
  name: string
  category_name: string
  selling_price_lbp: string
  unit_type: 'piece' | 'kg'
  stock_quantity: string
}

interface CheckoutOffer {
  id: string
  name: string
  selling_price_lbp: number
}

interface CartProductItem {
  itemType: 'product'
  product: CheckoutProduct
  quantity: number
}

interface CartOfferItem {
  itemType: 'offer'
  offer: CheckoutOffer
  quantity: number
}

type CartItem = CartProductItem | CartOfferItem

interface OpenReceiptState {
  id: string
  receiptName: string
  items: CartItem[]
  discountLbp: number
  discountNote: string
  unavailableItems?: (
    { productId: string; quantity: number } | { offerId: string; quantity: number }
  )[]
}

const formatLbpInput = (value: string): string => {
  if (!value) return ''

  const [integerPart, decimalPart] = value.split('.')

  const formattedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

  return decimalPart !== undefined ? `${formattedInteger}.${decimalPart}` : formattedInteger
}

function Checkout({ cashierName, onLogout }: CheckoutProps): React.JSX.Element {
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<CheckoutProduct[]>([])

  const [checkoutOffers, setCheckoutOffers] = useState<CheckoutOffer[]>([])
  const [offersLoading, setOffersLoading] = useState(false)

  const [receipts, setReceipts] = useState<OpenReceiptState[]>([])
  const [activeReceiptId, setActiveReceiptId] = useState<string | null>(null)
  const [receiptsLoading, setReceiptsLoading] = useState(true)
  const [receiptsError, setReceiptsError] = useState('')
  const [discountEditorOpen, setDiscountEditorOpen] = useState(false)

  const [quickProducts, setQuickProducts] = useState<CheckoutProduct[]>([])
  const [selectedQuickCategory, setSelectedQuickCategory] = useState('all')

  const [customersLoading, setCustomersLoading] = useState(false)

  const loadCustomers = async (search = ''): Promise<void> => {
    try {
      setCustomersLoading(true)

      const result = await window.api.getCustomers(search)

      setCustomers(result.filter((customer) => customer.is_active))
    } catch (error) {
      console.error('Could not load customers:', error)
      setCustomers([])
    } finally {
      setCustomersLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false

    const loadOffers = async (): Promise<void> => {
      setOffersLoading(true)

      try {
        const offers = await window.api.getCheckoutOffers()

        if (!cancelled) {
          setCheckoutOffers(offers)
        }
      } catch (error) {
        console.error('Could not load Checkout offers:', error)
      } finally {
        if (!cancelled) {
          setOffersLoading(false)
        }
      }
    }

    void loadOffers()

    return () => {
      cancelled = true
    }
  }, [])

  // Load products selected for Quick Products.
  useEffect(() => {
    let cancelled = false

    const loadQuickProducts = async (): Promise<void> => {
      try {
        const products = await window.api.getQuickCheckoutProducts()

        if (!cancelled) {
          setQuickProducts(products)
        }
      } catch (error) {
        console.error('Could not load Quick Products:', error)
      }
    }

    void loadQuickProducts()

    return () => {
      cancelled = true
    }
  }, [])

  const saveQueueRef = useRef<Promise<void>>(Promise.resolve())
  // Prevent duplicate sale submissions before React rerenders.
  const paymentInProgressRef = useRef(false)

  const deletedReceiptIdsRef = useRef<Set<string>>(new Set())

  const activeReceipt = receipts.find((receipt) => receipt.id === activeReceiptId)

  const cart = activeReceipt?.items ?? []

  const quickCategories = Array.from(
    new Set(quickProducts.map((product) => product.category_name))
  ).sort((a, b) => a.localeCompare(b))

  const showingOffers = selectedQuickCategory === 'offers'

  const filteredQuickProducts =
    selectedQuickCategory === 'all' || showingOffers
      ? quickProducts
      : quickProducts.filter((product) => product.category_name === selectedQuickCategory)

  const setCart = (updater: CartItem[] | ((previous: CartItem[]) => CartItem[])): void => {
    setReceipts((previous) =>
      previous.map((receipt) => {
        if (receipt.id !== activeReceiptId) return receipt

        return {
          ...receipt,
          items: typeof updater === 'function' ? updater(receipt.items) : updater
        }
      })
    )
  }

  // Create a new independent receipt.
  const createNewReceipt = async (): Promise<void> => {
    try {
      const created = await window.api.createOpenReceipt()

      setReceipts((previous) => [
        ...previous,
        {
          id: created.id,
          receiptName: created.receiptName || '',
          items: [],
          discountLbp: 0,
          discountNote: ''
        }
      ])

      setActiveReceiptId(created.id)
      setSearch('')
      setResults([])
      setMessage('')
      setSaleMessage('')
      setPaymentOpen(false)

      focusBarcodeInput()
    } catch (error) {
      console.error('Could not create receipt:', error)
      setReceiptsError('Could not create a new receipt.')
    }
  }

  // Switch to another receipt.
  const switchReceipt = (receiptId: string): void => {
    if (paymentOpen || paymentLoading) return

    setActiveReceiptId(receiptId)
    setDiscountEditorOpen(false)
    setSearch('')
    setResults([])
    setMessage('')
    setSaleMessage('')

    focusBarcodeInput()
  }
  // Delete an unfinished receipt safely.
  const deleteReceipt = async (receiptId: string): Promise<void> => {
    if (paymentOpen || paymentLoading) return

    const receipt = receipts.find((item) => item.id === receiptId)

    if (!receipt) return

    const confirmed = window.confirm(
      `Delete ${receipt.receiptName || 'this unfinished receipt'}? This cannot be undone.`
    )

    if (!confirmed) return

    try {
      deletedReceiptIdsRef.current.add(receiptId)

      // Wait for pending automatic saves before deleting.
      saveQueueRef.current = saveQueueRef.current
        .catch(() => undefined)
        .then(() => window.api.deleteOpenReceipt(receiptId).then(() => undefined))

      await saveQueueRef.current

      const remainingReceipts = receipts.filter((item) => item.id !== receiptId)

      if (remainingReceipts.length === 0) {
        const created = await window.api.createOpenReceipt()

        const newReceipt: OpenReceiptState = {
          id: created.id,
          receiptName: '',
          items: [],
          discountLbp: 0,
          discountNote: ''
        }

        setReceipts([newReceipt])
        setActiveReceiptId(created.id)
      } else {
        setReceipts(remainingReceipts)

        if (activeReceiptId === receiptId) {
          setActiveReceiptId(remainingReceipts[0].id)
        }
      }

      setSearch('')
      setResults([])
      setMessage('')
      focusBarcodeInput()
    } catch (error) {
      console.error('Could not delete receipt:', error)

      deletedReceiptIdsRef.current.delete(receiptId)

      setReceiptsError('Could not delete the receipt. Please try again.')
    }
  }

  useEffect(() => {
    let cancelled = false

    const restoreReceipts = async (): Promise<void> => {
      setReceiptsLoading(true)
      setReceiptsError('')

      try {
        const savedReceipts = await window.api.getOpenReceipts()

        if (cancelled) return

        // Create an initial receipt if this cashier has none.
        if (savedReceipts.length === 0) {
          const created = await window.api.createOpenReceipt()

          if (cancelled) return

          setReceipts([
            {
              id: created.id,
              receiptName: created.receiptName || '',
              items: [],
              discountLbp: 0,
              discountNote: ''
            }
          ])

          setActiveReceiptId(created.id)
          return
        }

        // Retrieve current product and active offer information.
        const productIds = [
          ...new Set(
            savedReceipts.flatMap((receipt) =>
              receipt.items
                .filter((item) => typeof item.productId === 'string')
                .map((item) => item.productId!)
            )
          )
        ]

        const [products, activeOffers] = await Promise.all([
          window.api.getCheckoutProductsByIds(productIds),
          window.api.getCheckoutOffers()
        ])

        if (cancelled) return

        const productMap = new Map(products.map((product) => [product.id, product]))
        const offerMap = new Map(activeOffers.map((offer) => [offer.id, offer]))

        const restoredReceipts: OpenReceiptState[] = savedReceipts.map((receipt) => {
          const restoredItems: CartItem[] = []
          const unavailableItems: (
            { productId: string; quantity: number } | { offerId: string; quantity: number }
          )[] = []
          for (const item of receipt.items) {
            if (typeof item.productId === 'string') {
              const product = productMap.get(item.productId)

              if (product) {
                restoredItems.push({
                  itemType: 'product',
                  product,
                  quantity: item.quantity
                })
              } else {
                unavailableItems.push(item)
              }
            } else if (typeof item.offerId === 'string') {
              const offer = offerMap.get(item.offerId)

              if (offer) {
                restoredItems.push({
                  itemType: 'offer',
                  offer,
                  quantity: item.quantity
                })
              } else {
                unavailableItems.push(item)
              }
            }
          }

          return {
            id: receipt.id,
            receiptName: receipt.receiptName || '',
            items: restoredItems,
            discountLbp: receipt.discountLbp || 0,
            discountNote: receipt.discountNote || '',
            unavailableItems
          }
        })

        setReceipts(restoredReceipts)
        setActiveReceiptId(restoredReceipts[0].id)

        if (restoredReceipts.some((receipt) => receipt.unavailableItems?.length)) {
          setMessage(
            'Some saved receipt products are no longer available. Review those receipts before payment.'
          )
        }
      } catch (error) {
        console.error('Could not restore open receipts:', error)
        if (!cancelled) {
          setReceiptsError('Could not restore saved receipts. Please try again.')
        }
      } finally {
        if (!cancelled) {
          setReceiptsLoading(false)
        }
      }
    }

    void restoreReceipts()

    return () => {
      cancelled = true
    }
  }, [])

  // Automatically save all unfinished receipts.
  useEffect(() => {
    if (receiptsLoading || receipts.length === 0) return

    const snapshot = receipts
      .filter((receipt) => !deletedReceiptIdsRef.current.has(receipt.id))
      .map((receipt) => ({
        id: receipt.id,
        receiptName: receipt.receiptName,
        discountLbp: receipt.discountLbp,
        discountNote: receipt.discountNote,
        items: [
          ...receipt.items
            .filter((item) => Number(item.quantity) > 0)
            .map((item) =>
              item.itemType === 'product'
                ? {
                    productId: item.product.id,
                    quantity: item.quantity
                  }
                : {
                    offerId: item.offer.id,
                    quantity: item.quantity
                  }
            ),
          ...(receipt.unavailableItems || [])
        ]
      }))

    const timer = window.setTimeout(() => {
      saveQueueRef.current = saveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          await Promise.all(
            snapshot.map((receipt) =>
              window.api.updateOpenReceipt(
                receipt.id,
                receipt.items,
                receipt.receiptName,
                receipt.discountLbp,
                receipt.discountNote
              )
            )
          )
        })
        .catch((error) => {
          console.error('Automatic receipt saving failed:', error)
          setReceiptsError('Could not save your receipts. Please check your connection.')
        })
    }, 400)

    return () => window.clearTimeout(timer)
  }, [receipts, receiptsLoading])

  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [discountMessage, setDiscountMessage] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const lbpPaymentInputRef = useRef<HTMLInputElement>(null)
  const focusBarcodeInput = (): void => {
    window.setTimeout(() => {
      searchRef.current?.focus()
      searchRef.current?.select()
    }, 100)
  }
  const scannerStartedAtRef = useRef<number | null>(null)
  const scannerDetectedRef = useRef(false)
  // Payment states
  const [paymentOpen, setPaymentOpen] = useState(false)

  // Customer credit sale states
  const [saleType, setSaleType] = useState<'cash' | 'credit'>('cash')

  const [customers, setCustomers] = useState<
    {
      id: string
      full_name: string
      phone: string | null
      is_active: boolean
    }[]
  >([])

  const [customerSearch, setCustomerSearch] = useState('')
  const [selectedCustomerId, setSelectedCustomerId] = useState('')
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false)

  const [paymentMethod, setPaymentMethod] = useState<'USD' | 'LBP' | 'MIXED'>('LBP')
  const [exchangeRate, setExchangeRate] = useState<number | null>(null)
  const [amountUsd, setAmountUsd] = useState('')
  const [amountLbp, setAmountLbp] = useState('')
  const [paymentLoading, setPaymentLoading] = useState(false)
  const [saleMessage, setSaleMessage] = useState('')
  const [displayThankYou, setDisplayThankYou] = useState(false)
  const lastDisplayCommandRef = useRef<string | null>(null)

  useEffect(() => {
    if (!paymentOpen || paymentMethod === 'USD') return

    const input = lbpPaymentInputRef.current

    if (input) {
      input.focus()
      input.setSelectionRange(0, 0)
    }
  }, [paymentOpen, paymentMethod])

  const loadLatestProductStock = async (): Promise<void> => {
    // The cart is cleared after a successful sale.
    // New searches retrieve fresh stock directly from PostgreSQL.
    setResults([])
  }
  // Search products in PostgreSQL
  const searchProducts = async (term: string): Promise<void> => {
    if (!term.trim()) {
      setResults([])
      return
    }

    setLoading(true)
    setMessage('')

    try {
      const products = await window.api.searchCheckoutProducts(term)
      setResults(products)
    } catch (error) {
      console.error(error)
      setMessage('Could not search products.')
      setResults([])
    } finally {
      setLoading(false)
    }
  }

  const [receiptData, setReceiptData] = useState<{
    saleNumber: string
    cashierName: string
    date: string
    items: ReceiptItem[]
    totalLbp: number
    exchangeRate: number
    originalSubtotalLbp: number
    discountLbp: number
    discountNote: string | null
  } | null>(null)

  // Detect rapid barcode input and search products
  useEffect(() => {
    const term = search.trim()

    if (!term) {
      setResults([])
      return
    }

    const timer = setTimeout(async () => {
      if (scannerDetectedRef.current) {
        scannerDetectedRef.current = false

        try {
          setLoading(true)

          const products = await window.api.searchCheckoutProducts(term)

          const exactMatch = products.find((product) => product.barcode === term)

          if (exactMatch) {
            addToCart(exactMatch)
          } else {
            setResults(products)
            setMessage('Barcode not found. Please check the product.')
          }
        } catch (error) {
          console.error(error)
          setMessage('Could not search for this barcode.')
        } finally {
          setLoading(false)
        }

        return
      }

      void searchProducts(term)
    }, 250)

    return () => clearTimeout(timer)
  }, [search])

  // Add ordinary product to cart
  const addToCart = (product: CheckoutProduct): void => {
    setTimeout(() => searchRef.current?.focus(), 50)
    scannerDetectedRef.current = false
    scannerStartedAtRef.current = null

    const availableStock = Number(product.stock_quantity)

    if (availableStock <= 0) {
      setMessage('This product is out of stock.')
      return
    }

    const existing = cart.find(
      (item) => item.itemType === 'product' && item.product.id === product.id
    )

    if (existing) {
      if (existing.quantity + 1 > availableStock) {
        setMessage('Not enough stock available.')
        return
      }

      setCart((previous) =>
        previous.map((item) =>
          item.itemType === 'product' && item.product.id === product.id
            ? { ...item, quantity: item.quantity + 1 }
            : item
        )
      )
    } else {
      setCart((previous) => [
        ...previous,
        {
          itemType: 'product',
          product,
          quantity: product.unit_type === 'kg' ? 0 : 1
        }
      ])
    }

    setMessage('')
    setSearch('')
    setResults([])
    setTimeout(() => searchRef.current?.focus(), 50)
  }

  // Add virtual offer to cart
  const addOfferToCart = (offer: CheckoutOffer): void => {
    setTimeout(() => searchRef.current?.focus(), 50)

    const existing = cart.find((item) => item.itemType === 'offer' && item.offer.id === offer.id)

    if (existing) {
      setCart((previous) =>
        previous.map((item) =>
          item.itemType === 'offer' && item.offer.id === offer.id
            ? { ...item, quantity: item.quantity + 1 }
            : item
        )
      )
    } else {
      setCart((previous) => [
        ...previous,
        {
          itemType: 'offer',
          offer,
          quantity: 1
        }
      ])
    }

    setMessage('')
    setSearch('')
    setResults([])
    setTimeout(() => searchRef.current?.focus(), 50)
  }

  // Handle barcode scanner Enter key
  const handleSearchKeyDown = async (
    event: React.KeyboardEvent<HTMLInputElement>
  ): Promise<void> => {
    if (event.key !== 'Enter' || !search.trim()) return

    event.preventDefault()

    const term = search.trim()

    setLoading(true)

    try {
      const products = await window.api.searchCheckoutProducts(term)

      const exactMatch = products.find((product) => product.barcode === term)

      if (exactMatch) {
        addToCart(exactMatch)
      } else if (products.length > 0) {
        setResults(products)
        setMessage('Select the correct product from the results.')
      } else if (products.length > 1) {
        setResults(products)
        setMessage('Select the correct product from the results.')
      } else {
        setResults([])
        setMessage('Product not found.')
      }
    } catch (error) {
      console.error(error)
      setMessage('Could not search for this product.')
    } finally {
      setLoading(false)
    }
  }

  // Update ordinary product quantity
  const updateCartQuantity = (productId: string, value: string): void => {
    const quantity = Number(value)

    if (value.trim() === '') {
      setCart((previous) =>
        previous.map((item) =>
          item.itemType === 'product' && item.product.id === productId
            ? { ...item, quantity: 0 }
            : item
        )
      )
      return
    }

    if (!Number.isFinite(quantity) || quantity < 0) return

    const item = cart.find(
      (entry) => entry.itemType === 'product' && entry.product.id === productId
    )

    if (!item || item.itemType !== 'product') return

    if (item.product.unit_type !== 'kg' && !Number.isInteger(quantity)) {
      setMessage('Piece quantities must be whole numbers.')
      return
    }

    if (quantity > Number(item.product.stock_quantity)) {
      setMessage('Not enough stock available.')
      return
    }

    setCart((previous) =>
      previous.map((entry) =>
        entry.itemType === 'product' && entry.product.id === productId
          ? { ...entry, quantity }
          : entry
      )
    )

    setMessage('')
  }

  // Change ordinary product quantity
  const changeQuantity = (productId: string, amount: number): void => {
    setCart((previous) =>
      previous.map((item) => {
        if (item.itemType !== 'product' || item.product.id !== productId) return item

        const newQuantity = item.quantity + amount

        if (newQuantity <= 0) return item

        if (newQuantity > Number(item.product.stock_quantity)) {
          setMessage('Not enough stock available.')
          return item
        }

        return { ...item, quantity: newQuantity }
      })
    )

    setMessage('')
    focusBarcodeInput()
  }

  // Change virtual offer quantity
  const changeOfferQuantity = (offerId: string, amount: number): void => {
    setCart((previous) =>
      previous.map((item) => {
        if (item.itemType !== 'offer' || item.offer.id !== offerId) return item

        const newQuantity = item.quantity + amount

        if (newQuantity < 1) return item

        return { ...item, quantity: newQuantity }
      })
    )

    setMessage('')
    focusBarcodeInput()
  }

  // Remove ordinary product
  const removeFromCart = (productId: string): void => {
    setCart((previous) =>
      previous.filter((item) => !(item.itemType === 'product' && item.product.id === productId))
    )

    focusBarcodeInput()
  }

  // Remove virtual offer
  const removeOfferFromCart = (offerId: string): void => {
    setCart((previous) =>
      previous.filter((item) => !(item.itemType === 'offer' && item.offer.id === offerId))
    )

    focusBarcodeInput()
  }

  // Calculate totals in LBP
  const originalSubtotal = cart.reduce((sum, item) => {
    const price =
      item.itemType === 'product'
        ? Number(item.product.selling_price_lbp)
        : item.offer.selling_price_lbp

    return sum + price * item.quantity
  }, 0)

  const discountLbp = activeReceipt?.discountLbp ?? 0
  useEffect(() => {
    if (discountLbp <= originalSubtotal) {
      setDiscountMessage('')
    }
  }, [discountLbp, originalSubtotal])
  const total = Math.max(0, originalSubtotal - discountLbp)

  const discountNote = activeReceipt?.discountNote ?? ''

  const itemCount = cart.reduce((sum, item) => sum + item.quantity, 0)

  useEffect(() => {
    let active = true

    const command = displayThankYou ? 'thank-you' : cart.length === 0 ? 'welcome' : `total:${total}`

    // Prevent duplicate display commands.
    if (lastDisplayCommandRef.current === command) {
      return
    }

    lastDisplayCommandRef.current = command

    const updateCustomerDisplay = async (): Promise<void> => {
      try {
        if (command === 'thank-you') {
          await window.api.setCustomerDisplayThankYou()
        } else if (command === 'welcome') {
          await window.api.setCustomerDisplayWelcome()
        } else {
          await window.api.setCustomerDisplayTotal(total)
        }
      } catch (error) {
        if (active) {
          console.warn('Customer display simulation failed:', error)
        }
      }
    }

    void updateCustomerDisplay()

    if (!displayThankYou) {
      return () => {
        active = false
      }
    }

    const timer = window.setTimeout(() => {
      setDisplayThankYou(false)
    }, 3000)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [cart.length, total, displayThankYou])

  const formatLBP = (value: number): string =>
    `${value.toLocaleString('en-US', {
      maximumFractionDigits: 2
    })} LBP`

  const receivedLbp = Number(amountLbp || 0) + Number(amountUsd || 0) * (exchangeRate || 0)

  const remainingLbp = Math.max(0, total - receivedLbp)
  const changeLbp = Math.max(0, receivedLbp - total)

  const openPayment = async (): Promise<void> => {
    setSaleMessage('')
    setAmountUsd('')
    setAmountLbp('000')
    setPaymentMethod('LBP')
    setSaleType('cash')
    setSelectedCustomerId('')
    setCustomerSearch('')

    try {
      const rate = await window.api.getCheckoutExchangeRate()

      if (!rate || rate <= 0) {
        setMessage('Please ask the Admin to configure the exchange rate.')
        return
      }

      setExchangeRate(rate)
      setPaymentOpen(true)
    } catch (error) {
      console.error(error)
      setMessage('Could not retrieve the exchange rate.')
    }
  }

  const changeSaleType = async (type: 'cash' | 'credit'): Promise<void> => {
    setSaleType(type)
    setSaleMessage('')
    setAmountUsd('')
    setAmountLbp('000')
    setPaymentMethod('LBP')
    setSelectedCustomerId('')
    setCustomerSearch('')
    setCustomerDropdownOpen(false)

    if (type === 'credit') {
      await loadCustomers('')
    } else {
      setCustomers([])
    }
  }

  const handleCompleteSale = async (): Promise<void> => {
    if (paymentInProgressRef.current) return

    if (cart.length === 0) {
      setSaleMessage('Your cart is empty.')
      return
    }

    if (activeReceipt?.unavailableItems?.length) {
      setSaleMessage('This receipt contains unavailable products. Resolve them before payment.')
      return
    }

    const invalidItem = cart.find((item) => {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
        return true
      }

      if (item.itemType === 'offer') {
        return !Number.isInteger(item.quantity)
      }

      if (item.quantity > Number(item.product.stock_quantity)) {
        return true
      }

      if (item.product.unit_type === 'piece' && !Number.isInteger(item.quantity)) {
        return true
      }

      if (
        item.product.unit_type === 'kg' &&
        Math.abs(item.quantity - Math.round(item.quantity * 1000) / 1000) > 0.000000001
      ) {
        return true
      }

      return false
    })

    if (invalidItem) {
      const itemName =
        invalidItem.itemType === 'offer' ? invalidItem.offer.name : invalidItem.product.name

      const missingWeight =
        invalidItem.itemType === 'product' &&
        invalidItem.product.unit_type === 'kg' &&
        invalidItem.quantity <= 0

      setSaleMessage(
        missingWeight
          ? `Please enter the weight for ${itemName}.`
          : `Invalid quantity or insufficient stock for ${itemName}.`
      )

      return
    }

    if (!exchangeRate || exchangeRate <= 0) {
      setSaleMessage('Exchange rate is unavailable.')
      return
    }

    // Allow discounts up to 100%, but never above the original subtotal.
    if (!Number.isFinite(discountLbp) || discountLbp < 0 || discountLbp > originalSubtotal) {
      setSaleMessage('Discount cannot exceed the original subtotal.')
      return
    }

    if (discountLbp === originalSubtotal && !discountNote.trim()) {
      setSaleMessage('Please enter a reason for the 100% discount.')
      return
    }

    const usd = Number(amountUsd || 0)
    const lbp = Number(amountLbp || 0)

    if (!Number.isFinite(usd) || !Number.isFinite(lbp) || usd < 0 || lbp < 0) {
      setSaleMessage('Please enter valid payment amounts.')
      return
    }

    if (saleType === 'credit' && !selectedCustomerId) {
      setSaleMessage('Select a customer for this credit sale.')
      return
    }

    const isFullyDiscounted = total === 0 && originalSubtotal > 0

    if (saleType === 'cash') {
      if (isFullyDiscounted) {
        if (usd !== 0 || lbp !== 0) {
          setSaleMessage('A fully discounted sale must have zero payment.')
          return
        }
      } else {
        if (paymentMethod === 'USD' && (usd <= 0 || lbp !== 0)) {
          setSaleMessage('Enter a valid USD payment.')
          return
        }

        if (paymentMethod === 'LBP' && (lbp <= 0 || usd !== 0)) {
          setSaleMessage('Enter a valid LBP payment.')
          return
        }

        if (paymentMethod === 'MIXED' && (usd <= 0 || lbp <= 0)) {
          setSaleMessage('Mixed payment requires both USD and LBP.')
          return
        }
      }
    } else {
      if (paymentMethod === 'USD' && lbp !== 0) {
        setSaleMessage('Invalid USD payment.')
        return
      }

      if (paymentMethod === 'LBP' && usd !== 0) {
        setSaleMessage('Invalid LBP payment.')
        return
      }

      if (paymentMethod === 'MIXED' && usd <= 0 && lbp <= 0 && !isFullyDiscounted) {
        setSaleMessage('Enter a payment amount or use LBP.')
        return
      }
    }

    const received = lbp + usd * exchangeRate

    if (saleType === 'cash' && received + 0.001 < total) {
      setSaleMessage('Payment is insufficient.')
      return
    }

    if (saleType === 'credit' && received > total + 0.001) {
      setSaleMessage('Payment cannot exceed the receipt total.')
      return
    }

    paymentInProgressRef.current = true
    setPaymentLoading(true)
    setSaleMessage('')

    try {
      const result = await window.api.completeSale({
        items: cart.map((item) => {
          if (item.itemType === 'product') {
            return {
              itemType: 'product' as const,
              productId: item.product.id,
              quantity: item.quantity
            }
          }

          return {
            itemType: 'offer' as const,
            offerId: item.offer.id,
            quantity: item.quantity
          }
        }),

        paymentMethod,
        amountUsd: paymentMethod === 'LBP' ? 0 : usd,
        amountLbp: paymentMethod === 'USD' ? 0 : lbp,
        saleType,
        customerId: saleType === 'credit' ? selectedCustomerId : undefined,
        discountLbp,
        discountNote
      })

      if (!result.success) {
        setSaleMessage(result.message)
        return
      }
      // Reset discount editor after successful payment.
      setDiscountEditorOpen(false)

      setDisplayThankYou(true)
      setResults([])
      setSearch('')
      setPaymentOpen(false)

      // Remove only the successfully paid receipt.
      const paidReceiptId = activeReceiptId

      if (paidReceiptId) {
        // Prevent automatic saving from recreating the completed receipt.
        deletedReceiptIdsRef.current.add(paidReceiptId)

        try {
          // Wait for any pending saves before deleting.
          saveQueueRef.current = saveQueueRef.current
            .catch(() => undefined)
            .then(() => window.api.deleteOpenReceipt(paidReceiptId).then(() => undefined))

          await saveQueueRef.current

          const remainingReceipts = receipts.filter((receipt) => receipt.id !== paidReceiptId)

          if (remainingReceipts.length > 0) {
            setReceipts(remainingReceipts)
            setActiveReceiptId(remainingReceipts[0].id)
          } else {
            // Create a fresh receipt when all receipts are completed.
            const created = await window.api.createOpenReceipt()

            setReceipts([
              {
                id: created.id,
                receiptName: '',
                items: [],
                discountLbp: 0,
                discountNote: ''
              }
            ])

            setActiveReceiptId(created.id)
          }
        } catch (error) {
          console.error('Sale completed, but open receipt cleanup failed:', error)

          setReceiptsError(
            'Sale completed successfully, but the old receipt could not be removed. Please notify the Admin.'
          )
        }
      }
      if (result.saleNumber && result.cashierName && result.date && result.receiptItems) {
        setReceiptData({
          saleNumber: result.saleNumber,
          cashierName: result.cashierName,
          date: result.date,
          items: result.receiptItems,
          originalSubtotalLbp: result.originalSubtotalLbp || 0,
          discountLbp: result.discountLbp || 0,
          discountNote: result.discountNote || null,
          totalLbp: result.totalLbp || 0,
          exchangeRate
        })
      }

      const changeText = `Return to customer: ${formatLBP(result.changeLbp || 0)}`

      setMessage(`Sale #${result.saleNumber} completed successfully. ${changeText}`)

      await loadLatestProductStock()
      setTimeout(() => searchRef.current?.focus(), 100)
    } catch (error) {
      console.error(error)
      setSaleMessage('Could not complete the sale. Please try again.')
    } finally {
      paymentInProgressRef.current = false
      setPaymentLoading(false)
    }
  }

  return (
    <div className="checkout-page">
      <header className="checkout-header">
        <div className="checkout-brand">
          <img src={posIcon} alt="AL-MOJTABA POS" className="checkout-logo" />
          <div>
            <strong>AL-MOJTABA POS</strong>
            <span>MINI MARKET</span>
          </div>
        </div>

        <div className="checkout-user">
          <UserRound size={19} />
          <div>
            <strong>{cashierName}</strong>
            <span>Cashier</span>
          </div>
          <button onClick={onLogout}>Logout</button>
        </div>
      </header>

      {/* OPEN RECEIPTS TABS */}
      <div className="open-receipts-bar">
        <div className="open-receipts-tabs">
          {receipts.map((receipt, index) => (
            <div
              key={receipt.id}
              className={
                activeReceiptId === receipt.id ? 'open-receipt-tab active' : 'open-receipt-tab'
              }
            >
              {/* Select receipt */}
              <button
                className="open-receipt-select"
                onClick={() => switchReceipt(receipt.id)}
                disabled={paymentLoading || paymentOpen}
              >
                <strong>{receipt.receiptName.trim() || `Receipt ${index + 1}`}</strong>

                <span>
                  {receipt.items.length + (receipt.unavailableItems?.length || 0)} products
                </span>
              </button>

              {/* Delete receipt */}
              <button
                type="button"
                className="open-receipt-delete"
                title="Delete unfinished receipt"
                onClick={() => void deleteReceipt(receipt.id)}
                disabled={paymentLoading || paymentOpen}
              >
                ×
              </button>
            </div>
          ))}
        </div>

        <button
          className="open-receipt-add"
          onClick={() => void createNewReceipt()}
          disabled={receiptsLoading || paymentLoading}
          title="Create new receipt"
        >
          <Plus size={20} />
          New Receipt
        </button>
      </div>

      <main className="checkout-content">
        <section className="checkout-products">
          <div className="checkout-title">
            <div>
              <h1>New Sale</h1>
              <p>Scan a barcode or search for products.</p>
            </div>
          </div>

          <div className="checkout-search-area">
            <div className="checkout-search-box">
              <ScanBarcode size={23} />

              <input
                ref={searchRef}
                value={search}
                onChange={(event) => {
                  const value = event.target.value
                  const now = Date.now()

                  if (value.length === 1) {
                    scannerStartedAtRef.current = now
                    scannerDetectedRef.current = false
                  }

                  if (
                    value.length >= 6 &&
                    scannerStartedAtRef.current !== null &&
                    now - scannerStartedAtRef.current < 700
                  ) {
                    scannerDetectedRef.current = true
                  }

                  setSearch(value)
                }}
                onKeyDown={(event) => void handleSearchKeyDown(event)}
                placeholder="Scan barcode or search by product name..."
                autoFocus
              />

              <Search size={20} />
            </div>
          </div>

          {message && <div className="checkout-message">{message}</div>}

          <div className="checkout-product-results">
            {loading ? (
              <p className="checkout-info">Searching products...</p>
            ) : results.length > 0 ? (
              results.map((product) => (
                <button
                  key={product.id}
                  className="checkout-result"
                  onClick={() => addToCart(product)}
                >
                  <div className="checkout-result-info">
                    <strong>{product.name}</strong>
                    <span>
                      {product.category_name} · {product.internal_code}
                    </span>
                    <span>
                      {product.barcode || 'No barcode'} · Stock: {product.stock_quantity}
                    </span>
                  </div>

                  <div className="checkout-result-price">
                    <strong>{formatLBP(Number(product.selling_price_lbp))}</strong>
                    <Plus size={19} />
                  </div>
                </button>
              ))
            ) : search.trim() ? (
              <div className="checkout-info">No matching products found.</div>
            ) : (
              <div className="checkout-product-area">
                <ScanBarcode size={45} />
                <strong>Ready to scan</strong>
                <p>Scan a barcode or search by product name.</p>
              </div>
            )}
          </div>

          {/* QUICK PRODUCTS AND OFFERS */}
          <section className="quick-products-section">
            <div className="quick-products-heading">
              <div>
                <h2>Quick Products</h2>
                <p>Click a product or offer to add it to the current receipt.</p>
              </div>

              <span>
                {showingOffers
                  ? `${checkoutOffers.length} offers`
                  : `${filteredQuickProducts.length} products`}
              </span>
            </div>

            <div className="quick-products-filter">
              <div className="quick-products-filter-controls">
                <div className="quick-products-category-select">
                  <label htmlFor="quick-products-category">Select Category</label>

                  <select
                    id="quick-products-category"
                    value={showingOffers ? 'all' : selectedQuickCategory}
                    onChange={(event) => setSelectedQuickCategory(event.target.value)}
                  >
                    <option value="all">All Categories</option>

                    {quickCategories.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  className={`quick-products-offers-button ${showingOffers ? 'active' : ''}`}
                  aria-pressed={showingOffers}
                  onClick={() => setSelectedQuickCategory(showingOffers ? 'all' : 'offers')}
                >
                  <Package size={17} />
                  Offers
                </button>
              </div>
            </div>

            {showingOffers ? (
              offersLoading ? (
                <div className="checkout-info">Loading offers...</div>
              ) : checkoutOffers.length === 0 ? (
                <div className="quick-products-empty">
                  <Package size={30} />
                  <strong>No active offers available</strong>
                  <p>Active offers created by the Admin will appear here.</p>
                </div>
              ) : (
                <div className="quick-products-grid">
                  {checkoutOffers.map((offer) => (
                    <button
                      key={`offer-${offer.id}`}
                      type="button"
                      className="quick-product-card"
                      onClick={() => addOfferToCart(offer)}
                    >
                      <strong>{offer.name}</strong>

                      <span className="quick-product-category">Virtual Offer</span>

                      <span className="quick-product-price">
                        {formatLBP(offer.selling_price_lbp)}
                      </span>

                      <span className="quick-product-add">
                        <Plus size={16} />
                        Add Offer
                      </span>
                    </button>
                  ))}
                </div>
              )
            ) : filteredQuickProducts.length === 0 ? (
              <div className="quick-products-empty">
                <Package size={30} />
                <strong>No Quick Products available</strong>
                <p>Enable products using Show in Cashier Quick Products in Product Management.</p>
              </div>
            ) : (
              <div className="quick-products-grid">
                {filteredQuickProducts.map((product) => (
                  <button
                    key={product.id}
                    type="button"
                    className="quick-product-card"
                    onClick={() => addToCart(product)}
                    disabled={Number(product.stock_quantity) <= 0}
                  >
                    <strong>{product.name}</strong>

                    <span className="quick-product-category">{product.category_name}</span>

                    <span className="quick-product-price">
                      {formatLBP(Number(product.selling_price_lbp))}
                    </span>

                    <span className="quick-product-stock">Stock: {product.stock_quantity}</span>

                    <span className="quick-product-add">
                      <Plus size={16} />
                      Add
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </section>

        <aside className="checkout-cart">
          <div className="cart-heading">
            <div>
              <ShoppingCart size={21} />
              <h2>Shopping Cart</h2>
            </div>
            <span>{itemCount} items</span>
          </div>

          <div className="receipt-customer-name">
            <label htmlFor="receipt-customer-name">Customer Name (Optional)</label>

            <input
              id="receipt-customer-name"
              type="text"
              maxLength={150}
              placeholder="Enter customer name or leave empty"
              value={activeReceipt?.receiptName || ''}
              onChange={(event) => {
                const value = event.target.value

                setReceipts((previous) =>
                  previous.map((receipt) =>
                    receipt.id === activeReceiptId ? { ...receipt, receiptName: value } : receipt
                  )
                )
              }}
              disabled={!activeReceipt}
            />
          </div>
          {cart.length === 0 ? (
            <div className="cart-empty">
              <ShoppingCart size={42} />
              <strong>Your cart is empty</strong>
              <p>Scanned products will appear here.</p>
            </div>
          ) : (
            <div className="cart-items">
              {cart.map((item) => {
                const isOffer = item.itemType === 'offer'

                const itemId = isOffer ? item.offer.id : item.product.id
                const itemName = isOffer ? item.offer.name : item.product.name

                const price = isOffer
                  ? item.offer.selling_price_lbp
                  : Number(item.product.selling_price_lbp)

                return (
                  <div className="cart-item" key={`${item.itemType}-${itemId}`}>
                    <div className="cart-item-info">
                      <strong>{itemName}</strong>
                      <span>
                        {formatLBP(price)}
                        {isOffer ? ' / offer' : ` / ${item.product.unit_type}`}
                      </span>
                    </div>

                    <div className="cart-item-controls">
                      {isOffer ? (
                        <>
                          <button
                            type="button"
                            onClick={() => changeOfferQuantity(itemId, -1)}
                            title="Decrease offer quantity"
                            disabled={item.quantity <= 1}
                          >
                            <Minus size={14} />
                          </button>

                          <strong>{item.quantity}</strong>

                          <button
                            type="button"
                            onClick={() => changeOfferQuantity(itemId, 1)}
                            title="Increase offer quantity"
                          >
                            <Plus size={14} />
                          </button>
                        </>
                      ) : item.product.unit_type === 'kg' ? (
                        <input
                          type="number"
                          min="0"
                          max={Number(item.product.stock_quantity)}
                          step="0.001"
                          value={item.quantity === 0 ? '' : item.quantity}
                          placeholder="Weight (kg)"
                          onChange={(event) => updateCartQuantity(itemId, event.target.value)}
                          className="cart-weight-input"
                        />
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => changeQuantity(itemId, -1)}
                            title="Decrease quantity"
                          >
                            <Minus size={14} />
                          </button>

                          <strong>{item.quantity}</strong>

                          <button
                            type="button"
                            onClick={() => changeQuantity(itemId, 1)}
                            title="Increase quantity"
                          >
                            <Plus size={14} />
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        className="cart-remove-btn"
                        onClick={() =>
                          isOffer ? removeOfferFromCart(itemId) : removeFromCart(itemId)
                        }
                        title={isOffer ? 'Remove offer' : 'Remove product'}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>

                    <div className="cart-item-total">{formatLBP(price * item.quantity)}</div>
                  </div>
                )
              })}
            </div>
          )}

          <div className="cart-summary">
            {/* Original subtotal */}
            <div>
              <span>Subtotal</span>
              <strong>{formatLBP(originalSubtotal)}</strong>
            </div>
            <button
              type="button"
              className="checkout-discount-toggle"
              onClick={() => setDiscountEditorOpen((previous) => !previous)}
            >
              {discountLbp > 0 ? 'Edit Discount' : 'Apply Discount'}
              {discountEditorOpen ? '-' : '+'}{' '}
            </button>
            {/* Discount controls */}
            {discountEditorOpen && (
              <div className="checkout-discount">
                <h3>Discount / Deduction</h3>

                <label>Amount to subtract (LBP)</label>

                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Enter discount amount"
                  value={discountLbp === 0 ? '' : formatLbpInput(String(discountLbp))}
                  onChange={(event) => {
                    setMessage('')
                    setDiscountMessage('')

                    const rawValue = event.target.value.replace(/,/g, '')

                    if (rawValue === '') {
                      setReceipts((previous) =>
                        previous.map((receipt) =>
                          receipt.id === activeReceiptId ? { ...receipt, discountLbp: 0 } : receipt
                        )
                      )
                      setDiscountMessage('')
                      setMessage('')
                      return
                    }

                    if (!/^\d*\.?\d*$/.test(rawValue)) return

                    const value = Number(rawValue)

                    if (!Number.isFinite(value) || value < 0) return

                    if (value > originalSubtotal) {
                      setDiscountMessage('Discount cannot exceed the receipt subtotal.')
                      return
                    }

                    setReceipts((previous) =>
                      previous.map((receipt) =>
                        receipt.id === activeReceiptId
                          ? { ...receipt, discountLbp: value }
                          : receipt
                      )
                    )

                    setDiscountMessage('')
                    setMessage('')
                  }}
                />
                {discountMessage && <p className="checkout-message">{discountMessage}</p>}
                <label>Reason (Optional)</label>

                <input
                  type="text"
                  maxLength={250}
                  placeholder=" discount"
                  value={discountNote}
                  onChange={(event) => {
                    const value = event.target.value

                    setReceipts((previous) =>
                      previous.map((receipt) =>
                        receipt.id === activeReceiptId
                          ? { ...receipt, discountNote: value }
                          : receipt
                      )
                    )
                  }}
                />
              </div>
            )}
            {/* Discount amount */}
            {discountLbp > 0 && (
              <div className="checkout-discount-row">
                <span>Discount</span>
                <strong>-{formatLBP(discountLbp)}</strong>
              </div>
            )}
            {/* Final total */}
            <div>
              <strong>Final Total</strong>
              <strong className="cart-total">{formatLBP(total)}</strong>
            </div>
            <button
              className="checkout-pay-btn"
              disabled={cart.length === 0 || receiptsLoading}
              onClick={() => void openPayment()}
            >
              Proceed to Payment
            </button>
            <button
              className="checkout-clear-btn"
              disabled={cart.length === 0}
              onClick={() => {
                setCart([])
                setSearch('')
                setResults([])
                focusBarcodeInput()
              }}
            >
              Clear Cart
            </button>
          </div>
        </aside>
      </main>

      {receiptsLoading && <div className="checkout-message">Loading saved receipts...</div>}
      {receiptsError && <div className="checkout-message">{receiptsError}</div>}

      {paymentOpen && (
        <div className="payment-overlay">
          <div className="payment-modal">
            <div className="payment-header">
              <div>
                <h2>Complete Payment</h2>
                <p>Choose how the customer will pay.</p>
              </div>

              <button
                className="payment-close"
                onClick={() => {
                  setPaymentOpen(false)
                  window.setTimeout(() => searchRef.current?.focus(), 150)
                }}
                disabled={paymentLoading}
              >
                X
              </button>
            </div>

            <label>Sale Type</label>

            <div className="payment-methods">
              <button
                type="button"
                className={saleType === 'cash' ? 'payment-method selected' : 'payment-method'}
                onClick={() => void changeSaleType('cash')}
                disabled={paymentLoading}
              >
                Cash Sale
              </button>

              <button
                type="button"
                className={saleType === 'credit' ? 'payment-method selected' : 'payment-method'}
                onClick={() => void changeSaleType('credit')}
                disabled={paymentLoading}
              >
                Credit Sale
              </button>
            </div>

            {saleType === 'credit' && (
              <div className="credit-customer-section">
                <label>Select Customer *</label>

                <input
                  className="payment-input"
                  type="text"
                  value={customerSearch}
                  onChange={(event) => {
                    const value = event.target.value
                    setCustomerSearch(value)
                    setSelectedCustomerId('')
                    void loadCustomers(value)
                  }}
                  placeholder="Search customer by name or phone..."
                  disabled={paymentLoading}
                />

                <div className="credit-customer-dropdown">
                  <button
                    type="button"
                    className="payment-input credit-customer-trigger"
                    onClick={() => setCustomerDropdownOpen((open) => !open)}
                    disabled={paymentLoading || customersLoading}
                  >
                    <span>
                      {customers.find((customer) => customer.id === selectedCustomerId)
                        ? (() => {
                            const customer = customers.find(
                              (item) => item.id === selectedCustomerId
                            )!
                            return `${customer.full_name}${customer.phone ? ` - ${customer.phone}` : ''}`
                          })()
                        : customersLoading
                          ? 'Searching customers...'
                          : 'Choose a customer...'}
                    </span>
                    <span>{customerDropdownOpen ? '▲' : '▼'}</span>
                  </button>

                  {customerDropdownOpen && (
                    <div className="credit-customer-options">
                      {customers.length > 0 ? (
                        customers.map((customer) => (
                          <button
                            type="button"
                            key={customer.id}
                            className={
                              selectedCustomerId === customer.id
                                ? 'credit-customer-option selected'
                                : 'credit-customer-option'
                            }
                            onClick={() => {
                              setSelectedCustomerId(customer.id)
                              setCustomerDropdownOpen(false)
                            }}
                          >
                            {customer.full_name}
                            {customer.phone ? ` - ${customer.phone}` : ''}
                          </button>
                        ))
                      ) : (
                        <div className="credit-customer-empty">No matching customers found.</div>
                      )}
                    </div>
                  )}
                </div>
                {!customersLoading && customers.length === 0 && (
                  <p className="payment-error">
                    No matching customers found. Check the name or register the customer first.
                  </p>
                )}
              </div>
            )}

            <div className="payment-total">
              <span>Total Amount</span>
              <strong>{formatLBP(total)}</strong>
              <small>USD equivalent: ${(total / exchangeRate!).toFixed(2)}</small>
            </div>

            <div className="payment-rate">
              Exchange rate: 1 USD = {exchangeRate!.toLocaleString('en-US')} LBP
            </div>

            <label>Payment Method</label>

            <div className="payment-methods">
              {(['USD', 'LBP', 'MIXED'] as const).map((method) => (
                <button
                  key={method}
                  className={
                    paymentMethod === method ? 'payment-method selected' : 'payment-method'
                  }
                  onClick={() => {
                    setPaymentMethod(method)
                    setAmountUsd('')
                    setAmountLbp(method === 'USD' ? '' : '000')
                    setSaleMessage('')
                  }}
                >
                  {method === 'MIXED' ? 'Mixed' : method}
                </button>
              ))}
            </div>

            {(paymentMethod === 'USD' || paymentMethod === 'MIXED') && (
              <>
                <label>Cash Received (USD)</label>
                <input
                  className="payment-input"
                  type="text"
                  inputMode="decimal"
                  value={amountUsd}
                  onChange={(event) => {
                    const value = event.target.value.replace(/[^\d.]/g, '')

                    const decimalIndex = value.indexOf('.')

                    const normalized =
                      decimalIndex === -1
                        ? value
                        : value.slice(0, decimalIndex + 1) +
                          value
                            .slice(decimalIndex + 1)
                            .replace(/\./g, '')
                            .slice(0, 2)

                    setAmountUsd(normalized)
                  }}
                  placeholder="Enter USD amount"
                />
              </>
            )}

            {(paymentMethod === 'LBP' || paymentMethod === 'MIXED') && (
              <>
                <label>Cash Received (LBP)</label>
                <input
                  className="payment-input"
                  type="text"
                  ref={lbpPaymentInputRef}
                  inputMode="numeric"
                  value={formatLbpInput(amountLbp)}

                  onChange={(event) => {
                    const input = event.currentTarget
                    const digits = input.value.replace(/\D/g, '')

                    // Keep the final three zeros reserved.
                    const prefix = digits.endsWith('000') ? digits.slice(0, -3) : digits

                    const normalized = `${prefix}000`

                    setAmountLbp(normalized)

                    // Keep the cursor immediately before the three zeros.
                    let cursorPosition = 0
                    let digitCount = 0

                    const formatted = formatLbpInput(normalized)

                    while (cursorPosition < formatted.length && digitCount < prefix.length) {
                      if (/\d/.test(formatted[cursorPosition])) {
                        digitCount++
                      }

                      cursorPosition++
                    }

                    window.requestAnimationFrame(() => {
                      if (lbpPaymentInputRef.current) {
                        lbpPaymentInputRef.current.setSelectionRange(cursorPosition, cursorPosition)
                      }
                    })
                  }}

                  placeholder="Enter LBP amount"
                />
              </>
            )}

            <div className="payment-calculation">
              {saleType === 'credit' ? (
                <>
                  <span>Remaining Customer Debt</span>
                  <strong className="payment-remaining">{formatLBP(remainingLbp)}</strong>
                </>
              ) : remainingLbp > 0 ? (
                <>
                  <span>Remaining Balance</span>
                  <strong className="payment-remaining">{formatLBP(remainingLbp)}</strong>
                </>
              ) : (
                <>
                  <span>Change to return (LBP)</span>
                  <strong className="payment-change">{formatLBP(changeLbp)}</strong>
                </>
              )}
            </div>

            {saleMessage && <p className="payment-error">{saleMessage}</p>}

            <div className="payment-actions">
              <button
                className="payment-cancel"
                onClick={() => {
                  setPaymentOpen(false)
                  window.setTimeout(() => searchRef.current?.focus(), 150)
                }}
                disabled={paymentLoading}
              >
                Cancel
              </button>

              <button
                className="payment-confirm"
                onClick={() => void handleCompleteSale()}
                disabled={
                  paymentLoading ||
                  (saleType === 'cash' && remainingLbp > 0) ||
                  (saleType === 'credit' && receivedLbp > total + 0.001) ||
                  (saleType === 'credit' && !selectedCustomerId)
                }
              >
                {paymentLoading
                  ? 'Processing...'
                  : saleType === 'credit'
                    ? 'Complete Credit Sale'
                    : 'Confirm Payment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {receiptData && (
        <Receipt
          saleNumber={receiptData.saleNumber}
          cashierName={receiptData.cashierName}
          date={receiptData.date}
          items={receiptData.items}
          totalLbp={receiptData.totalLbp}
          originalSubtotalLbp={receiptData.originalSubtotalLbp}
          discountLbp={receiptData.discountLbp}
          discountNote={receiptData.discountNote}
          autoPrint={false}
          exchangeRate={receiptData.exchangeRate}
          onClose={() => {
            setReceiptData(null)
            setMessage('')
            setTimeout(() => searchRef.current?.focus(), 100)
          }}
        />
      )}
    </div>
  )
}
export default Checkout

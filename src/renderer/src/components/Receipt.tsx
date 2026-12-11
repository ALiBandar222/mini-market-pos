import { useEffect, useRef, useState } from 'react'
import '../assets/receipt.css'
import alMojtabaLogo from '../assets/Al-Mojtaba Mini Market Logo.png'
import { createPortal } from 'react-dom'
import { toPng } from 'html-to-image'

export interface ReceiptItem {
  name: string
  quantity: number
  unitType: 'piece' | 'kg'
  unitPriceLbp: number
  subtotalLbp: number
}

interface ReceiptProps {
  saleNumber: string
  cashierName: string
  date: string
  items: ReceiptItem[]
  totalLbp: number
  originalSubtotalLbp?: number
  discountLbp?: number
  discountNote?: string | null
  exchangeRate: number
  autoPrint?: boolean
  onClose: () => void
}

function Receipt({
  saleNumber,
  cashierName,
  date,
  items,
  exchangeRate,
  autoPrint = false,
  totalLbp,
  originalSubtotalLbp = totalLbp,
  discountLbp = 0,
  discountNote,
  onClose
}: ReceiptProps): React.JSX.Element {
  const formatMoney = (value: number): string =>
    value.toLocaleString('en-US', {
      maximumFractionDigits: 2
    })

  const receiptRef = useRef<HTMLDivElement>(null)
  const [printing, setPrinting] = useState(false)
  const [printMessage, setPrintMessage] = useState('')
  const [printSuccess, setPrintSuccess] = useState(false)

  const autoPrintAttempted = useRef(false)
  const printInProgressRef = useRef(false)

  const handlePrint = async (): Promise<void> => {
    if (printInProgressRef.current) return

    printInProgressRef.current = true
    setPrinting(true)
    setPrintMessage('')

    try {
      await document.fonts.ready

      const receipt = receiptRef.current

      if (!receipt) {
        throw new Error('Receipt element not found.')
      }

      // Wait for logo.
      const logo = receipt.querySelector<HTMLImageElement>('.receipt-logo')

      if (logo && !logo.complete) {
        await new Promise<void>((resolve, reject) => {
          logo.onload = () => resolve()
          logo.onerror = () => reject(new Error('Receipt logo failed to load.'))
        })
      }

      if (logo?.decode) {
        await logo.decode().catch(() => undefined)
      }

      // Wait for layout.
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve())
        })
      })

      const receiptRect = receipt.getBoundingClientRect()

      console.log('RECEIPT OVERFLOW DIAGNOSTIC:', {
        receiptWidth: receiptRect.width,
        receiptScrollWidth: receipt.scrollWidth,
        receiptClientWidth: receipt.clientWidth,
        receiptHeight: receiptRect.height
      })

      const elementsToCheck = [
        '.receipt-header',
        '.receipt-logo',
        '.receipt-cashier',
        '.receipt-items-table',
        '.receipt-grand-total',
        '.receipt-footer'
      ]

      elementsToCheck.forEach((selector) => {
        const element = receipt.querySelector<HTMLElement>(selector)

        if (!element) return

        const rect = element.getBoundingClientRect()

        console.log(selector, {
          width: rect.width,
          left: rect.left - receiptRect.left,
          right: rect.right - receiptRect.left,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          overflow: element.scrollWidth > element.clientWidth
        })
      })

      // Inspect individual receipt contents.
      const inspectSelectors = [
        '.receipt-logo',
        '.receipt-items-table th',
        '.receipt-items-table td',
        '.receipt-grand-total > div',
        '.receipt-footer p',
        '.receipt-footer small'
      ]

      console.log('DETAILED RECEIPT CONTENT MEASUREMENTS:')

      inspectSelectors.forEach((selector) => {
        const elements = receipt.querySelectorAll<HTMLElement>(selector)

        elements.forEach((element, index) => {
          const rect = element.getBoundingClientRect()

          console.log(selector, index, {
            text: element.textContent?.trim(),
            width: Number(rect.width.toFixed(2)),
            left: Number((rect.left - receiptRect.left).toFixed(2)),
            right: Number((rect.right - receiptRect.left).toFixed(2)),
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth
          })
        })
      })

      console.log('LOGO ORIGINAL DIMENSIONS:', {
        naturalWidth: logo?.naturalWidth,
        naturalHeight: logo?.naturalHeight,
        renderedWidth: logo?.getBoundingClientRect().width,
        renderedHeight: logo?.getBoundingClientRect().height
      })

      const logoRect = logo?.getBoundingClientRect()

      console.log('LOGO POSITION INSIDE RECEIPT:', {
        logoTopPx: logoRect ? logoRect.top - receiptRect.top : null,

        logoHeightPx: logoRect?.height,

        receiptTopPadding: getComputedStyle(receipt).paddingTop,

        receiptTopMargin: getComputedStyle(receipt).marginTop
      })

      const criticalElements = [
        '.receipt-grand-total > div strong:first-child',
        '.receipt-grand-total > div strong:last-child',
        '.receipt-footer p:nth-child(2)',
        '.receipt-footer small'
      ]

      criticalElements.forEach((selector) => {
        const element = receipt.querySelector<HTMLElement>(selector)

        if (!element) return

        const rect = element.getBoundingClientRect()
        const style = getComputedStyle(element)

        console.log('CRITICAL TEXT:', selector, {
          text: element.textContent?.trim(),
          width: rect.width,
          left: rect.left - receiptRect.left,
          right: rect.right - receiptRect.left,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          fontSize: style.fontSize,
          whiteSpace: style.whiteSpace,
          overflow: style.overflow
        })
      })

      if (receiptRect.width <= 0 || receiptRect.height <= 0) {
        throw new Error('Invalid receipt dimensions.')
      }

      const footer = receipt.querySelector('.receipt-footer')

      if (!footer) {
        throw new Error('Receipt footer not found.')
      }

      const footerRect = footer.getBoundingClientRect()

      const contentHeightPx = Math.ceil(Math.max(receipt.scrollHeight, receiptRect.height))

      const footerBottomPx = footerRect.bottom - receiptRect.top

      if (footerBottomPx > contentHeightPx + 1) {
        throw new Error('Receipt footer exceeds the receipt boundaries.')
      }

      // Capture receipt at 576px printable image width.
      const targetWidthPx = 576
      const pixelRatio = targetWidthPx / receiptRect.width

      console.log('DIRECT USB RECEIPT DIMENSIONS:', {
        widthPx: targetWidthPx,
        heightPx: Math.ceil(contentHeightPx * pixelRatio),
        widthMm: 72,
        contentHeightPx,
        footerComplete: footerBottomPx <= contentHeightPx + 1
      })

      const imageDataUrl = await toPng(receipt, {
        backgroundColor: '#ffffff',
        width: receipt.offsetWidth,
        height: receipt.scrollHeight,
        pixelRatio: 575 / receipt.getBoundingClientRect().width,
        cacheBust: true,
        style: {
          position: 'static',
          transform: 'none',
          left: '0',
          top: '0',
          margin: '0',
          overflow: 'visible'
        }
      })

      const image = new Image()

      image.src = imageDataUrl

      await image.decode()

      console.log('ACTUAL PNG DIMENSIONS:', {
        width: image.naturalWidth,
        height: image.naturalHeight
      })
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height

      const context = canvas.getContext('2d')

      if (context) {
        context.drawImage(image, 0, 0)

        const imageData = context.getImageData(0, 0, image.width, image.height)

        let firstContentRow = image.height

        for (let y = 0; y < image.height; y++) {
          let hasContent = false

          for (let x = 0; x < image.width; x += 5) {
            const index = (y * image.width + x) * 4

            const r = imageData.data[index]
            const g = imageData.data[index + 1]
            const b = imageData.data[index + 2]
            const a = imageData.data[index + 3]

            if (a > 20 && (r < 245 || g < 245 || b < 245)) {
              hasContent = true
              break
            }
          }

          if (hasContent) {
            firstContentRow = y
            break
          }
        }

        console.log('ACTUAL PNG TOP BLANK PIXELS:', firstContentRow)
      }

      if (!imageDataUrl.startsWith('data:image/png;base64,')) {
        throw new Error('Receipt PNG generation failed.')
      }

      console.log('Receipt PNG generated successfully.')

      // Send image through the manufacturer's USB SDK.
      const result = await window.api.printReceiptDirect(imageDataUrl)

      console.log('DIRECT XPRINTER RESULT:', result)

      setPrintMessage(result.message)
      setPrintSuccess(result.success)

      if (!result.success) {
        console.error('Printer helper output:', result.output)
      }
    } catch (error) {
      console.error('Direct receipt printing error:', error)

      setPrintMessage(error instanceof Error ? error.message : 'Could not print receipt.')

      setPrintSuccess(false)
    } finally {
      printInProgressRef.current = false
      setPrinting(false)
    }
  }

  useEffect(() => {
    if (autoPrint && !autoPrintAttempted.current) {
      autoPrintAttempted.current = true
      void handlePrint()
    }
  }, [autoPrint, saleNumber])

  return createPortal(
    <div className="receipt-overlay">
      <div className="receipt-window">
        <div className="receipt-actions">
          <button
            className="receipt-print-btn"
            onClick={() => void handlePrint()}
            disabled={printing}
          >
            {printing ? 'Printing...' : 'Print / Retry Print'}
          </button>

          <button className="receipt-close-btn" onClick={onClose} disabled={printing}>
            Close Receipt
          </button>
        </div>

        {printMessage && (
          <p className={printSuccess ? 'settings-success' : 'settings-error'}>{printMessage}</p>
        )}

        <div className="thermal-receipt" id="thermal-receipt" ref={receiptRef}>
          <div className="receipt-header">
            <img src={alMojtabaLogo} alt="AL-Mojtaba Mini Market" className="receipt-logo" />
            <h2>SALES RECEIPT #{saleNumber || 'N/A'}</h2>
            <p>Tel: 71032338 </p>
            <p>
              {new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Asia/Beirut',
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: true
              }).format(new Date(date))}
            </p>{' '}
          </div>

          <div className="receipt-divider" />

          <div className="receipt-cashier">
            <span>Cashier:</span>
            <strong>{cashierName}</strong>
          </div>

          <div className="receipt-divider" />

          <table className="receipt-items-table">
            <colgroup>
              <col className="receipt-col-product" />
              <col className="receipt-col-price" />
              <col className="receipt-col-qty" />
              <col className="receipt-col-total" />
            </colgroup>

            <thead>
              <tr>
                <th>Product</th>
                <th>Price</th>
                <th>Qty</th>
                <th>Total</th>
              </tr>
            </thead>

            <tbody>
              {items.map((item, index) => (
                <tr key={index} data-receipt-product-row>
                  <td className="receipt-product-name" dir="auto">
                    <strong>{item.name}</strong>
                  </td>

                  <td className="receipt-unit-price">{formatMoney(item.unitPriceLbp)}</td>

                  <td className="receipt-quantity">
                    {item.quantity}
                    {item.unitType === 'kg' ? ' kg' : ''}
                  </td>

                  <td className="receipt-line-total">{formatMoney(item.subtotalLbp)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="receipt-divider" />
          <div className="receipt-grand-total">
            {discountLbp > 0 && (
              <>
                <div className="receipt-subtotal-row">
                  <span>Subtotal</span>
                  <strong>{formatMoney(originalSubtotalLbp)} LBP</strong>
                </div>

                <div className="receipt-discount-row">
                  <span>Disc.</span>
                  <strong>-{formatMoney(discountLbp)} LBP</strong>
                </div>

                {discountNote && (
                  <div className="receipt-discount-note">Reason: {discountNote}</div>
                )}
              </>
            )}

            <div className="receipt-final-total">
              <strong>TOTAL :</strong>

              <div>
                <strong>{formatMoney(totalLbp)} LBP</strong>
                <strong className="receipt-usd-total">
                  ${(totalLbp / exchangeRate).toFixed(2)}
                </strong>
              </div>
            </div>
          </div>

          <div className="receipt-divider" />

          <div className="receipt-footer">
            <p dir="rtl">شكراً لزيارتكم</p>

            <p>THANK YOU FOR SHOPPING WITH US</p>

            <small className="receipt-programmer">Programmed by Ali H Bandar</small>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}

export default Receipt

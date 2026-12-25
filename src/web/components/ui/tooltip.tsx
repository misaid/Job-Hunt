"use client"

import * as React from "react"
import * as TooltipPrimitive from "@radix-ui/react-tooltip"

import { cn } from "@/lib/utils"

const ProviderMounted = React.createContext(false)

function TooltipProvider({
  delayDuration = 400,
  skipDelayDuration = 300,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <ProviderMounted.Provider value={true}>
      <TooltipPrimitive.Provider delayDuration={delayDuration} skipDelayDuration={skipDelayDuration} {...props} />
    </ProviderMounted.Provider>
  )
}

const Tooltip = TooltipPrimitive.Root

const TooltipTrigger = TooltipPrimitive.Trigger

const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 4, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      className={cn(
        "z-50 overflow-hidden rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground jh-tooltip origin-(--radix-tooltip-content-transform-origin)",
        className
      )}
      {...props}
    />
  </TooltipPrimitive.Portal>
))
TooltipContent.displayName = TooltipPrimitive.Content.displayName

interface TipProps extends Pick<React.ComponentProps<typeof TooltipPrimitive.Root>, "open" | "onOpenChange"> {
  label: React.ReactNode
  side?: React.ComponentProps<typeof TooltipPrimitive.Content>["side"]
  /** The one control the tooltip belongs to. It must take a ref and spread its props (a plain button does). */
  children: React.ReactElement
}

function Tip({ label, side, children, ...root }: TipProps) {
  const provided = React.useContext(ProviderMounted)
  const tip = (
    <Tooltip {...root}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent {...(side === undefined ? {} : { side })}>{label}</TooltipContent>
    </Tooltip>
  )
  return provided ? tip : <TooltipProvider>{tip}</TooltipProvider>
}

export { Tip, Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }

"use client"

import * as React from "react"
import { Drawer as DrawerPrimitive } from "vaul"

import { cn } from "@/lib/utils"

function Drawer(props: React.ComponentProps<typeof DrawerPrimitive.Root>) {
  // O reposicionamento por teclado é feito pelo ViewportSync (variáveis --vv-*); o do vaul brigava com ele.
  return <DrawerPrimitive.Root data-slot="drawer" repositionInputs={false} {...props} />
}

function DrawerTrigger(props: React.ComponentProps<typeof DrawerPrimitive.Trigger>) {
  return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />
}

function DrawerPortal(props: React.ComponentProps<typeof DrawerPrimitive.Portal>) {
  return <DrawerPrimitive.Portal data-slot="drawer-portal" {...props} />
}

function DrawerClose(props: React.ComponentProps<typeof DrawerPrimitive.Close>) {
  return <DrawerPrimitive.Close data-slot="drawer-close" {...props} />
}

function DrawerOverlay({ className, style, ...props }: React.ComponentProps<typeof DrawerPrimitive.Overlay>) {
  return (
    <DrawerPrimitive.Overlay
      data-slot="drawer-overlay"
      className={cn("fixed inset-x-0 z-50 bg-black/50", className)}
      style={{
        // Janela realmente visível (sem a parte coberta pelo teclado do iOS).
        top: "var(--vv-top, 0px)",
        height: "var(--vv-height, 100dvh)",
        ...style,
      }}
      {...props}
    />
  )
}

function DrawerContent({ className, style, children, ...props }: React.ComponentProps<typeof DrawerPrimitive.Content>) {
  return (
    <DrawerPortal>
      <DrawerOverlay />
      <DrawerPrimitive.Content
        data-slot="drawer-content"
        className={cn(
          "fixed inset-x-0 z-50 flex flex-col rounded-t-2xl border bg-background",
          className
        )}
        style={{
          // O painel ocupa só a janela visível: com o teclado aberto ele encolhe e o rodapé fica acima do teclado.
          top: "calc(var(--vv-top, 0px) + 8px)",
          height: "calc(var(--vv-height, 100dvh) - 8px)",
          maxHeight: "calc(var(--vv-height, 100dvh) - 8px)",
          ...style,
        }}
        {...props}
      >
        <div data-slot="drawer-handle" className="absolute left-1/2 top-2 h-1.5 w-12 -translate-x-1/2 rounded-full bg-brand-line" />
        {children}
      </DrawerPrimitive.Content>
    </DrawerPortal>
  )
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="drawer-header" className={cn("grid gap-1.5 p-4 text-center sm:text-left", className)} {...props} />
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="drawer-footer" className={cn("mt-auto flex flex-col gap-2 p-4", className)} {...props} />
}

function DrawerTitle({ className, ...props }: React.ComponentProps<typeof DrawerPrimitive.Title>) {
  return <DrawerPrimitive.Title data-slot="drawer-title" className={cn("font-semibold", className)} {...props} />
}

function DrawerDescription({ className, ...props }: React.ComponentProps<typeof DrawerPrimitive.Description>) {
  return <DrawerPrimitive.Description data-slot="drawer-description" className={cn("text-sm text-muted-foreground", className)} {...props} />
}

export {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerOverlay,
  DrawerPortal,
  DrawerTitle,
  DrawerTrigger,
}

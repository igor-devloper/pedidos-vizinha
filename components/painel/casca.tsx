"use client";

import {
  BarChart3,
  Bike,
  Bot,
  ChefHat,
  ClipboardList,
  Cookie,
  ExternalLink,
  House,
  LogOut,
  Megaphone,
  Package,
  Settings,
  TicketPercent,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { DetalhePedido } from "@/components/painel/pedidos/detalhe";
import { api, usePainel } from "@/components/painel/painel-provider";
import { Label } from "@/components/ui/label";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Switch } from "@/components/ui/switch";
import { diaDeHoje } from "@/lib/painel/formato";

type ItemMenu = { href: string; nome: string; icone: LucideIcon };

const MENU: { grupo: string; itens: ItemMenu[] }[] = [
  {
    grupo: "Dia a dia",
    itens: [
      { href: "/manhia", nome: "Início", icone: House },
      { href: "/manhia/pedidos", nome: "Pedidos", icone: ClipboardList },
      { href: "/manhia/producao", nome: "Produção", icone: ChefHat },
      { href: "/manhia/entregas", nome: "Entregas", icone: Bike },
    ],
  },
  {
    grupo: "Cardápio",
    itens: [
      { href: "/manhia/produtos", nome: "Produtos", icone: Package },
      { href: "/manhia/sabores", nome: "Salgados", icone: Cookie },
      { href: "/manhia/cupons", nome: "Cupons", icone: TicketPercent },
    ],
  },
  {
    grupo: "Negócio",
    itens: [
      { href: "/manhia/analise", nome: "Análise", icone: BarChart3 },
      { href: "/manhia/mensagens", nome: "Mensagens", icone: Megaphone },
      { href: "/manhia/bot", nome: "WhatsApp e bot", icone: Bot },
      { href: "/manhia/configuracoes", nome: "Configurações", icone: Settings },
    ],
  },
];

export function CascaPainel({ menuAberto, children }: { menuAberto: boolean; children: ReactNode }) {
  const caminho = usePathname();
  const paginaAtual = MENU.flatMap((grupo) => grupo.itens).find((item) => item.href === caminho)?.nome ?? "Painel";

  return (
    <SidebarProvider defaultOpen={menuAberto} className="painel">
      <MenuLateral caminho={caminho} />
      <SidebarInset className="min-w-0">
        <div className="painel-topo sticky top-0 z-20 flex h-14 items-center gap-3 border-b bg-background/95 px-3 backdrop-blur md:px-5">
          <SidebarTrigger className="size-11 md:size-9" aria-label="Abrir ou fechar o menu" />
          <span className="truncate font-bold text-ink md:hidden">{paginaAtual}</span>
          <div className="ml-auto flex items-center gap-3">
            <SemConexao />
            <LojaAberta />
          </div>
        </div>
        {children}
      </SidebarInset>
      <DetalhePedido />
    </SidebarProvider>
  );
}

function MenuLateral({ caminho }: { caminho: string }) {
  const { pedidos } = usePainel();
  const { setOpenMobile } = useSidebar();
  const router = useRouter();
  const hoje = diaDeHoje();
  const contagem: Record<string, number> = {
    "/manhia/pedidos": pedidos.filter((pedido) => pedido.status === "PAGO").length,
    "/manhia/entregas": pedidos.filter(
      (pedido) => pedido.entrega && pedido.dia === hoje && (pedido.status === "PAGO" || pedido.status === "PRONTO"),
    ).length,
  };

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="p-3 group-data-[collapsible=icon]:p-2">
        <Link href="/manhia" onClick={() => setOpenMobile(false)} className="flex items-center gap-2.5 rounded-lg">
          <Image src="/vizinha-logo.png" alt="" width={36} height={36} className="size-9 shrink-0 rounded-full bg-white object-cover group-data-[collapsible=icon]:size-8" />
          <span className="truncate font-extrabold text-white group-data-[collapsible=icon]:hidden">Vizinha Salgateria</span>
        </Link>
      </SidebarHeader>
      <SidebarContent>
        {MENU.map((grupo) => (
          <SidebarGroup key={grupo.grupo}>
            <SidebarGroupLabel className="text-xs text-sidebar-foreground/80">{grupo.grupo}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {grupo.itens.map((item) => (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      asChild
                      isActive={caminho === item.href}
                      tooltip={item.nome}
                      className="h-11 text-sm font-medium data-[active=true]:font-bold md:h-9"
                    >
                      <Link href={item.href} onClick={() => setOpenMobile(false)}>
                        <item.icone aria-hidden="true" />
                        <span>{item.nome}</span>
                      </Link>
                    </SidebarMenuButton>
                    {contagem[item.href] ? (
                      <SidebarMenuBadge className="!top-1/2 right-2 -translate-y-1/2 rounded-md bg-white/15 px-1.5 text-white peer-hover/menu-button:text-white peer-data-[active=true]/menu-button:text-white">
                        {contagem[item.href]}
                      </SidebarMenuBadge>
                    ) : null}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild tooltip="Ver o site" className="h-11 text-sm md:h-9">
              <a href="/" target="_blank" rel="noreferrer">
                <ExternalLink aria-hidden="true" />
                <span>Ver o site</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Sair"
              className="h-11 text-sm md:h-9"
              onClick={async () => {
                await api("/api/manhia/logout", "POST").catch(() => undefined);
                router.refresh();
              }}
            >
              <LogOut aria-hidden="true" />
              <span>Sair</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

function SemConexao() {
  const { semConexao } = usePainel();
  if (!semConexao) return null;
  return (
    <span role="status" className="flex items-center gap-1.5 text-sm font-semibold text-closed">
      <WifiOff className="size-4" aria-hidden="true" />
      <span className="max-sm:sr-only">Sem conexão, tentando de novo</span>
    </span>
  );
}

function LojaAberta() {
  const { configuracoes, salvarConfiguracoes } = usePainel();
  const aberta = configuracoes.isOpen;
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor="loja-aberta" className={`py-2 text-sm font-bold whitespace-nowrap ${aberta ? "text-open" : "text-closed"}`}>
        {aberta ? "Loja aberta" : "Loja fechada"}
      </Label>
      <Switch
        id="loja-aberta"
        checked={aberta}
        onCheckedChange={(isOpen) => void salvarConfiguracoes({ isOpen }, isOpen ? "Loja aberta no site." : "Loja fechada no site.")}
        className="data-[state=checked]:bg-[#12894b]"
      />
    </div>
  );
}

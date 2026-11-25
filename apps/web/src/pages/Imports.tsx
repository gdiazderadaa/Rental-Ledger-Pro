import { Layout } from "@/components/layout/Layout";
import { IntegrationSettings } from "@/components/IntegrationSettings";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Mail, RefreshCw, ShieldCheck, Inbox } from "lucide-react";

export default function Imports() {
  return (
    <Layout>
      <div className="mb-8">
        <h1 className="text-3xl font-display font-extrabold text-foreground flex items-center gap-3">
          <Mail size={28} className="text-primary" /> Importaciones
        </h1>
        <p className="text-muted-foreground mt-1">Sincronización de Gmail, reservas detectadas y correos que necesitan revisión.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <Card><CardContent className="p-4 flex items-center gap-3"><RefreshCw className="text-primary"/><div><p className="font-semibold">Sincronización automática</p><p className="text-xs text-muted-foreground">Cada 5 minutos mediante el programador configurado</p></div></CardContent></Card>
        <Card><CardContent className="p-4 flex items-center gap-3"><Inbox className="text-primary"/><div><p className="font-semibold">Bandeja de revisión</p><p className="text-xs text-muted-foreground">Correos incompletos o ambiguos</p></div></CardContent></Card>
        <Card><CardContent className="p-4 flex items-center gap-3"><ShieldCheck className="text-primary"/><div><p className="font-semibold">Importación segura</p><p className="text-xs text-muted-foreground">Deduplicación por identificador de Gmail y reserva</p></div></CardContent></Card>
      </div>
      <IntegrationSettings />
    </Layout>
  );
}

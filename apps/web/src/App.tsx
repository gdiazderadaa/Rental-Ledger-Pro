import { Switch, Route, Router as WouterRouter, Redirect } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { AuthProvider } from "@/contexts/AuthContext";
import { LoginDialog } from "@/components/LoginDialog";

import Summary from "./pages/Summary";
import Reservations from "./pages/Reservations";
import Cleanings from "./pages/Cleanings";
import Forecast from "./pages/Forecast";
import Gastos from "./pages/Gastos";
import Settings from "./pages/Settings";
import PushSetup from "./pages/PushSetup";
import Imports from "./pages/Imports";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});

function Router() {
  return (
    <Switch>
      <Route path="/" component={Summary} />
      <Route path="/reservations" component={Reservations} />
      <Route path="/cleanings" component={Cleanings} />
      <Route path="/forecast" component={Forecast} />
      <Route path="/gastos" component={Gastos} />
      <Route path="/imports" component={Imports} />
      <Route path="/settings" component={Settings} />
      <Route path="/push-setup" component={PushSetup} />
      {/* Fallback to summary / root on unknown paths */}
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
            <Router />
          </WouterRouter>
          <Toaster />
          <LoginDialog />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;

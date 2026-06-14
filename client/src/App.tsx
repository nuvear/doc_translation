import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import UploadPage from "./pages/transcreation/UploadPage";
import JobPage from "./pages/transcreation/JobPage";
import ReviewPage from "./pages/transcreation/ReviewPage";
import Home from "./pages/Home";

function Router() {
  return (
    <Switch>
      <Route path="/" component={UploadPage} />
      <Route path="/upload" component={UploadPage} />
      <Route path="/job/:jobId" component={JobPage} />
      <Route path="/review/:jobId" component={ReviewPage} />
      <Route path="/demo" component={Home} />
      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;

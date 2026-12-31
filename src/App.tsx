import { HashRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "./features/auth/context/AuthContext";
import { ProtectedRoute } from "./features/auth/components/ProtectedRoute";
import { LoginPage } from "./features/auth/pages/LoginPage";
import { MainLayout } from "./components/layout/MainLayout";
import { BillingPage } from "./features/billing/pages/BillingPage";
import { InventoryPage } from "./features/inventory/pages/InventoryPage";
import { SalesPage } from "./features/sales/pages/SalesPage";
import { PurchasesPage } from "./features/purchases/pages/PurchasesPage";
import { CustomersPage } from "./features/customers/pages/CustomersPage";
import { UsersPage } from "./features/users/pages/UsersPage";
import { SettingsPage } from "./features/settings/pages/SettingsPage";
import { GstReportPage } from "./features/reports/pages/GstReportPage";
import { UpdateChecker } from "./components/common/UpdateChecker";
import "./App.css";

function App() {
  return (
    <AuthProvider>
      <UpdateChecker />
      <HashRouter>
        <Routes>
          {/* Public Login Route */}
          <Route path="/login" element={<LoginPage />} />

          {/* Protected Routes for Authenticated Shop Owner */}
          <Route element={<ProtectedRoute allowedRoles={["admin"]} />}>
            <Route path="/" element={<MainLayout />}>
              <Route index element={<Navigate to="/billing" replace />} />
              <Route path="billing" element={<BillingPage />} />
              <Route path="inventory" element={<InventoryPage />} />
              <Route path="purchases" element={<PurchasesPage />} />
              <Route path="sales" element={<SalesPage />} />
              <Route path="sales-history" element={<SalesPage />} />
              <Route path="customers" element={<CustomersPage />} />
              <Route path="gst-report" element={<GstReportPage />} />
              <Route path="reports" element={<GstReportPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="users" element={<UsersPage />} />
              <Route path="*" element={<Navigate to="/billing" replace />} />
            </Route>
          </Route>

          {/* Fallback to login */}
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </HashRouter>
    </AuthProvider>
  );
}


export default App;

// import { useEffect, useState } from "react";
// import { initializeDatabase } from "./lib/initDatabase";
// import {
//   createProduct,
//   getProducts,
// } from "./repositories/productRepository";
// import type { Product } from "./types/product";

// export default function App() {
//   const [products, setProducts] = useState<Product[]>([]);
//   const [status, setStatus] = useState("Initializing...");

//   async function refreshProducts() {
//     const items = await getProducts();
//     setProducts(items);
//   }

//   useEffect(() => {
//     initializeDatabase()
//       .then(refreshProducts)
//       .then(() => setStatus("Database ready"))
//       .catch((error: unknown) => {
//         console.error(error);
//         setStatus("Initialization failed");
//       });
//   }, []);

//   async function addTestProduct() {
//     try {
//       await createProduct({
//         name: "Rice 1 kg",
//         barcode: "890000000001",
//         sku: "RICE-001",
//         category: "Grains",
//         unit: "packet",
//         purchasePricePaise: 5500,
//         sellingPricePaise: 6500,
//         initialStock: 20,
//       });

//       await refreshProducts();
//       setStatus("Product saved successfully");
//     } catch (error) {
//       console.error(error);
//       setStatus("Could not save product. Check the console.");
//     }
//   }

//   return (
//     <main style={{ padding: 32 }}>
//       <h1>Grocery Mart POS</h1>
//       <p>{status}</p>

//       <button onClick={addTestProduct}>
//         Add Test Product
//       </button>

//       <h2>Products</h2>

//       {products.map((product) => (
//         <div key={product.id}>
//           {product.name} — ₹
//           {(product.selling_price_paise / 100).toFixed(2)}
//           {" | Stock: "}
//           {product.stock_quantity}
//         </div>
//       ))}
//     </main>
//   );
// }

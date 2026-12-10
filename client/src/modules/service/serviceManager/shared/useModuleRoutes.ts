import { useLocation } from "react-router-dom";
import { routes } from "../../../../routes";

export function useServiceOperationsRoutes() {
  const { pathname } = useLocation();
  return pathname.startsWith("/service/")
    ? {
        enquiryDetail: routes.service.enquiryDetail,
        orderDetail: routes.service.orderDetail,
        cancellationDetail: routes.service.cancellationDetail,
      }
    : {
        enquiryDetail: routes.manager.services.details,
        orderDetail: routes.manager.services.service_order_details,
        cancellationDetail: routes.manager.services.cancellation_detail,
      };
}

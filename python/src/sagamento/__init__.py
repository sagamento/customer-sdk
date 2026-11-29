"""The Sagamento API for Python: one client for every resource.

    from sagamento import Sagamento

    api = Sagamento(token=token)
    station = api.stations.get(station_id)
    for s in api.organizations.stations.list(organization_id):
        ...
"""

from ._errors import SagamentoError
from ._resources import AsyncSagamento, Sagamento
from ._retry import RetryPolicy

__all__ = ["AsyncSagamento", "RetryPolicy", "Sagamento", "SagamentoError"]

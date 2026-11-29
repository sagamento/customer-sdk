# sagamento

The Sagamento API for TypeScript and JavaScript: one client for every resource.

```ts
import { Sagamento } from "sagamento";

const api = new Sagamento({ token });
const station = await api.stations.get(stationId);
```

Documentation: https://developer.sagamento.com/sdk/typescript

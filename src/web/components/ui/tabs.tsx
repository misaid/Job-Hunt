import { cn } from '@/lib/utils';

export function Tabs({ defaultValue, value, onValueChange, className, children, ...props }: React.HTMLAttributes<HTMLDivElement> & { defaultValue?: string; value?: string; onValueChange?: (v: string) => void }) {
  return <div className={cn('w-full', className)} {...props}>{children}</div>;
}
export const TabsList = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('inline-flex h-10 items-center justify-center rounded-md bg-muted p-1 text-muted-foreground', className)} {...props} />
);
export const TabsTrigger = ({ className, value, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { value: string }) => (
  <button
    className={cn(
      'inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm',
      className
    )}
    data-state={value ? 'active' : 'inactive'}
    {...props}
  />
);
export const TabsContent = ({ className, value, ...props }: React.HTMLAttributes<HTMLDivElement> & { value: string }) => (
  <div
    className={cn('mt-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2', className)}
    data-state={value ? 'active' : 'inactive'}
    {...props}
  />
);

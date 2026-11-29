import { zodResolver } from '@hookform/resolvers/zod'
import { Shield01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

import { panelApi, readSession } from './api'

const schema = z.object({
  username: z.string().min(1).max(128),
  password: z.string().min(1).max(1024),
})

export function Login() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
  })
  const login = useMutation({
    mutationFn: async (values: z.infer<typeof schema>) => {
      await panelApi.post('/login', values)
      return readSession()
    },
    onSuccess: (session) => {
      form.reset()
      client.setQueryData(['panel', 'session'], session)
    },
  })
  return (
    <main className='grid min-h-svh place-items-center px-4 py-12'>
      <div className='w-full max-w-md'>
        <p className='mb-8 text-center text-sm font-semibold tracking-widest'>
          NEW API
        </p>
        <section className='panel-surface p-7 sm:p-9'>
          <div className='bg-primary/8 text-primary mb-6 inline-flex rounded-xl p-3'>
            <HugeiconsIcon icon={Shield01Icon} size={25} aria-hidden='true' />
          </div>
          <h1 className='text-2xl font-semibold tracking-tight'>
            {t('Backup operations')}
          </h1>
          <p className='text-muted-foreground mt-2 text-sm leading-6'>
            {t('Sign in to view service health and find a backup to restore.')}
          </p>
          <form
            className='mt-7'
            onSubmit={form.handleSubmit((values) => login.mutate(values))}
          >
            <FieldGroup>
              <Field data-invalid={Boolean(form.formState.errors.username)}>
                <FieldLabel htmlFor='username'>{t('Username')}</FieldLabel>
                <Input
                  id='username'
                  autoComplete='username'
                  required
                  className='h-10'
                  {...form.register('username')}
                  aria-invalid={Boolean(form.formState.errors.username)}
                />
              </Field>
              <Field data-invalid={Boolean(form.formState.errors.password)}>
                <FieldLabel htmlFor='password'>{t('Password')}</FieldLabel>
                <Input
                  id='password'
                  type='password'
                  autoComplete='current-password'
                  required
                  className='h-10'
                  {...form.register('password')}
                  aria-invalid={Boolean(form.formState.errors.password)}
                />
              </Field>
              {login.isError && (
                <p role='alert' className='text-destructive text-sm'>
                  {t(
                    'Sign-in failed. Check your credentials or try again later.'
                  )}
                </p>
              )}
              <Button
                type='submit'
                className='h-10 w-full'
                disabled={login.isPending}
              >
                {login.isPending ? t('Signing in…') : t('Sign in')}
              </Button>
            </FieldGroup>
          </form>
        </section>
        <p className='text-muted-foreground mt-6 text-center text-xs leading-5'>
          {t(
            'Read-only access. Restore backups manually from the server terminal.'
          )}
        </p>
      </div>
    </main>
  )
}
